#include "net.hpp"
#include "config.hpp"

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <curl/curl.h>
#include <deque>
#include <mutex>
#include <psp2/io/fcntl.h>
#include <psp2/kernel/threadmgr.h>
#include <psp2/libssl.h>
#include <psp2/net/http.h>
#include <psp2/net/net.h>
#include <psp2/net/netctl.h>
#include <psp2/sysmodule.h>
#include <thread>
#include <vector>

#include "cJSON.h"

static bool g_net_inited = false;
static std::string g_base_url = "http://192.168.1.222:8888";
static bool g_using_wan = false;
static std::mutex g_url_mtx;

static std::mutex g_main_mtx;
static std::deque<std::function<void()>> g_main_queue;

static std::mutex g_work_mtx;
static std::deque<std::function<void()>> g_work_queue;
static std::atomic<bool> g_work_stop{false};
static std::vector<SceUID> g_workers;

static void* g_net_mem = nullptr;

static int worker_entry(SceSize args, void* argp) {
    (void)args;
    (void)argp;
    while (!g_work_stop.load()) {
        std::function<void()> job;
        {
            std::lock_guard<std::mutex> lk(g_work_mtx);
            if (!g_work_queue.empty()) {
                job = std::move(g_work_queue.front());
                g_work_queue.pop_front();
            }
        }
        if (job) {
            job();
        } else {
            sceKernelDelayThread(8 * 1000);
        }
    }
    return 0;
}

void net_init() {
    if (g_net_inited) return;
    sceSysmoduleLoadModule(SCE_SYSMODULE_NET);
    sceSysmoduleLoadModule(SCE_SYSMODULE_SSL);
    sceSysmoduleLoadModule(SCE_SYSMODULE_HTTP);

    constexpr int kNetMemSize = 4 * 1024 * 1024;
    g_net_mem = std::malloc(kNetMemSize);
    SceNetInitParam initparam{};
    initparam.memory = g_net_mem;
    initparam.size = kNetMemSize;
    initparam.flags = 0;
    sceNetInit(&initparam);
    sceNetCtlInit();
    sceSslInit(1024 * 1024);
    sceHttpInit(2 * 1024 * 1024);
    curl_global_init(CURL_GLOBAL_ALL);

    g_base_url = app_config().lan_url;
    if (g_base_url.empty()) g_base_url = "http://192.168.1.222:8888";

    g_work_stop.store(false);
    for (int i = 0; i < 4; ++i) {
        char tname[32];
        std::snprintf(tname, sizeof(tname), "nv_worker_%d", i);
        SceUID th = sceKernelCreateThread(tname, worker_entry, 0x10000100, 0x40000, 0, 0, nullptr);
        if (th >= 0) {
            sceKernelStartThread(th, 0, nullptr);
            g_workers.push_back(th);
        }
    }
    g_net_inited = true;
}

void net_shutdown() {
    if (!g_net_inited) return;
    g_work_stop.store(true);
    for (SceUID th : g_workers) {
        sceKernelWaitThreadEnd(th, nullptr, nullptr);
        sceKernelDeleteThread(th);
    }
    g_workers.clear();
    curl_global_cleanup();
    sceHttpTerm();
    sceSslTerm();
    sceNetCtlTerm();
    sceNetTerm();
    if (g_net_mem) {
        std::free(g_net_mem);
        g_net_mem = nullptr;
    }
    g_net_inited = false;
}

std::string net_base_url() {
    std::lock_guard<std::mutex> lk(g_url_mtx);
    return g_base_url;
}

void net_set_base_url(const std::string& url) {
    std::string u = url;
    while (!u.empty() && u.back() == '/') u.pop_back();
    std::lock_guard<std::mutex> lk(g_url_mtx);
    g_base_url = u;
}

bool net_is_wan() {
    std::lock_guard<std::mutex> lk(g_url_mtx);
    return g_using_wan;
}

void net_clear_cookie() {
    std::lock_guard<std::mutex> lk(g_url_mtx);
    app_config().cookie.clear();
}

static std::string current_cookie() {
    std::lock_guard<std::mutex> lk(g_url_mtx);
    return app_config().cookie;
}

static void set_cookie(const std::string& val) {
    std::lock_guard<std::mutex> lk(g_url_mtx);
    app_config().cookie = val;
}

static std::string make_full_url(const std::string& path_or_url) {
    if (path_or_url.rfind("http://", 0) == 0 || path_or_url.rfind("https://", 0) == 0) {
        return path_or_url;
    }
    std::string base = net_base_url();
    if (!path_or_url.empty() && path_or_url.front() == '/') return base + path_or_url;
    return base + "/" + path_or_url;
}

static size_t write_string_cb(char* ptr, size_t size, size_t nmemb, void* userdata) {
    auto* s = static_cast<std::string*>(userdata);
    size_t total = size * nmemb;
    if (s->size() + total > 64 * 1024 * 1024) return 0;
    s->append(ptr, total);
    return total;
}

struct HeaderCtx {
    std::string set_cookie;
    std::string slices;
};

static size_t header_cb(char* buffer, size_t size, size_t nitems, void* userdata) {
    size_t total = size * nitems;
    auto* hc = static_cast<HeaderCtx*>(userdata);
    std::string line(buffer, total);
    auto trim = [](std::string x) {
        while (!x.empty() && (x.back() == '\r' || x.back() == '\n' || x.back() == ' ')) x.pop_back();
        while (!x.empty() && x.front() == ' ') x.erase(x.begin());
        return x;
    };
    if (line.size() >= 11 && strncasecmp(line.c_str(), "Set-Cookie:", 11) == 0) {
        std::string val = trim(line.substr(11));
        size_t semi = val.find(';');
        if (semi != std::string::npos) val = val.substr(0, semi);
        if (val.rfind("novanas_session=", 0) == 0) {
            hc->set_cookie = val;
        }
    } else if (line.size() >= 13 && strncasecmp(line.c_str(), "X-Img-Slices:", 13) == 0) {
        hc->slices = trim(line.substr(13));
    }
    return total;
}

static void configure_common(CURL* curl, int timeout_sec, HeaderCtx* hc, std::string& cookie_copy) {
    curl_easy_setopt(curl, CURLOPT_FOLLOWLOCATION, 1L);
    curl_easy_setopt(curl, CURLOPT_TIMEOUT, static_cast<long>(timeout_sec));
    curl_easy_setopt(curl, CURLOPT_CONNECTTIMEOUT, static_cast<long>(std::min(5, timeout_sec)));
    curl_easy_setopt(curl, CURLOPT_SSL_VERIFYPEER, 0L);
    curl_easy_setopt(curl, CURLOPT_SSL_VERIFYHOST, 0L);
    curl_easy_setopt(curl, CURLOPT_NOSIGNAL, 1L);
    curl_easy_setopt(curl, CURLOPT_USERAGENT, "NovaVita/1.0 PSVita");
    curl_easy_setopt(curl, CURLOPT_HEADERFUNCTION, header_cb);
    curl_easy_setopt(curl, CURLOPT_HEADERDATA, hc);
    if (!cookie_copy.empty()) {
        curl_easy_setopt(curl, CURLOPT_COOKIE, cookie_copy.c_str());
    }
}

std::string url_encode(const std::string& s) {
    CURL* c = curl_easy_init();
    if (!c) return s;
    char* esc = curl_easy_escape(c, s.c_str(), static_cast<int>(s.size()));
    std::string out = esc ? std::string(esc) : s;
    if (esc) curl_free(esc);
    curl_easy_cleanup(c);
    return out;
}

struct XferCtx {
    std::function<void(long long, long long)> cb;
    std::atomic<bool>* cancel_flag = nullptr;
};

static int xfer_cb(void* clientp, curl_off_t dltotal, curl_off_t dlnow, curl_off_t, curl_off_t) {
    auto* xc = static_cast<XferCtx*>(clientp);
    if (xc && xc->cancel_flag && xc->cancel_flag->load()) return 1;
    if (xc && xc->cb) xc->cb(static_cast<long long>(dlnow), static_cast<long long>(dltotal));
    return 0;
}

HttpResponse http_get(const std::string& path_or_url, int timeout_sec, std::atomic<bool>* cancel_flag) {
    HttpResponse res;
    CURL* curl = curl_easy_init();
    if (!curl) {
        res.error = "curl init failed";
        return res;
    }
    std::string url = make_full_url(path_or_url);
    std::string cookie_copy = current_cookie();
    HeaderCtx hc;
    XferCtx xctx{nullptr, cancel_flag};
    configure_common(curl, timeout_sec, &hc, cookie_copy);
    curl_easy_setopt(curl, CURLOPT_URL, url.c_str());
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, write_string_cb);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &res.body);
    if (cancel_flag) {
        curl_easy_setopt(curl, CURLOPT_NOPROGRESS, 0L);
        curl_easy_setopt(curl, CURLOPT_XFERINFOFUNCTION, xfer_cb);
        curl_easy_setopt(curl, CURLOPT_XFERINFODATA, &xctx);
    }

    CURLcode rc = curl_easy_perform(curl);
    curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &res.status);
    if (rc != CURLE_OK) {
        res.error = (rc == CURLE_ABORTED_BY_CALLBACK) ? "已取消" : curl_easy_strerror(rc);
    }
    res.set_cookie = hc.set_cookie;
    res.header_slices = hc.slices;
    curl_easy_cleanup(curl);
    return res;
}

HttpResponse http_post_json(const std::string& path, const std::string& json_body, int timeout_sec,
                            std::atomic<bool>* cancel_flag) {
    HttpResponse res;
    CURL* curl = curl_easy_init();
    if (!curl) {
        res.error = "curl init failed";
        return res;
    }
    std::string url = make_full_url(path);
    std::string cookie_copy = current_cookie();
    HeaderCtx hc;
    XferCtx xctx{nullptr, cancel_flag};
    configure_common(curl, timeout_sec, &hc, cookie_copy);
    struct curl_slist* headers = nullptr;
    headers = curl_slist_append(headers, "Content-Type: application/json");
    curl_easy_setopt(curl, CURLOPT_URL, url.c_str());
    curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);
    curl_easy_setopt(curl, CURLOPT_POST, 1L);
    curl_easy_setopt(curl, CURLOPT_POSTFIELDS, json_body.c_str());
    curl_easy_setopt(curl, CURLOPT_POSTFIELDSIZE, static_cast<long>(json_body.size()));
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, write_string_cb);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &res.body);
    if (cancel_flag) {
        curl_easy_setopt(curl, CURLOPT_NOPROGRESS, 0L);
        curl_easy_setopt(curl, CURLOPT_XFERINFOFUNCTION, xfer_cb);
        curl_easy_setopt(curl, CURLOPT_XFERINFODATA, &xctx);
    }

    CURLcode rc = curl_easy_perform(curl);
    curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &res.status);
    if (rc != CURLE_OK) {
        res.error = (rc == CURLE_ABORTED_BY_CALLBACK) ? "已取消" : curl_easy_strerror(rc);
    }
    res.set_cookie = hc.set_cookie;
    curl_slist_free_all(headers);
    curl_easy_cleanup(curl);
    return res;
}

struct ReadFileCtx {
    SceUID fd = -1;
    long long sent = 0;
    long long total = 0;
    std::function<void(long long, long long)> cb;
};

static size_t read_file_cb(char* ptr, size_t size, size_t nmemb, void* userdata) {
    auto* ctx = static_cast<ReadFileCtx*>(userdata);
    size_t want = size * nmemb;
    int got = sceIoRead(ctx->fd, ptr, static_cast<SceSize>(want));
    if (got < 0) return CURL_READFUNC_ABORT;
    if (got == 0) return 0;
    ctx->sent += got;
    if (ctx->cb) ctx->cb(ctx->sent, ctx->total);
    return static_cast<size_t>(got);
}

HttpResponse http_post_raw_file(const std::string& path, const std::string& local_file,
                                std::function<void(long long, long long)> progress,
                                int timeout_sec) {
    HttpResponse res;
    long long fsize = file_size_bytes(local_file);
    if (fsize <= 0) {
        res.error = "本地文件为空或不存在";
        return res;
    }
    SceUID fd = sceIoOpen(local_file.c_str(), SCE_O_RDONLY, 0);
    if (fd < 0) {
        res.error = "无法打开本地文件";
        return res;
    }
    CURL* curl = curl_easy_init();
    if (!curl) {
        sceIoClose(fd);
        res.error = "curl init failed";
        return res;
    }
    ReadFileCtx rctx{fd, 0, fsize, progress};
    std::string url = make_full_url(path);
    std::string cookie_copy = current_cookie();
    HeaderCtx hc;
    configure_common(curl, timeout_sec, &hc, cookie_copy);
    struct curl_slist* headers = nullptr;
    headers = curl_slist_append(headers, "Content-Type: application/octet-stream");
    curl_easy_setopt(curl, CURLOPT_URL, url.c_str());
    curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);
    curl_easy_setopt(curl, CURLOPT_POST, 1L);
    curl_easy_setopt(curl, CURLOPT_POSTFIELDSIZE_LARGE, static_cast<curl_off_t>(fsize));
    curl_easy_setopt(curl, CURLOPT_READFUNCTION, read_file_cb);
    curl_easy_setopt(curl, CURLOPT_READDATA, &rctx);
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, write_string_cb);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &res.body);

    CURLcode rc = curl_easy_perform(curl);
    curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &res.status);
    if (rc != CURLE_OK) res.error = curl_easy_strerror(rc);
    curl_slist_free_all(headers);
    curl_easy_cleanup(curl);
    sceIoClose(fd);
    return res;
}

struct WriteFileCtx {
    SceUID fd = -1;
    long long written = 0;
    bool io_err = false;
};

static size_t write_file_cb(char* ptr, size_t size, size_t nmemb, void* userdata) {
    auto* ctx = static_cast<WriteFileCtx*>(userdata);
    size_t want = size * nmemb;
    if (want == 0) return 0;
    int put = sceIoWrite(ctx->fd, ptr, static_cast<SceSize>(want));
    if (put != static_cast<int>(want)) {
        ctx->io_err = true;
        return 0;
    }
    ctx->written += put;
    return want;
}

bool http_download_file(const std::string& path_or_url, const std::string& dst_path,
                        std::function<void(long long, long long)> progress,
                        std::string* out_err,
                        int timeout_sec,
                        std::atomic<bool>* cancel_flag,
                        long* out_http_status) {
    if (out_http_status) *out_http_status = 0;
    size_t slash = dst_path.rfind('/');
    if (slash != std::string::npos) ensure_dir_recursive(dst_path.substr(0, slash));
    std::string tmp_path = dst_path + ".tmp";
    SceUID fd = sceIoOpen(tmp_path.c_str(), SCE_O_WRONLY | SCE_O_CREAT | SCE_O_TRUNC, 0777);
    if (fd < 0) {
        if (out_err) *out_err = "无法创建临时文件";
        return false;
    }
    CURL* curl = curl_easy_init();
    if (!curl) {
        sceIoClose(fd);
        sceIoRemove(tmp_path.c_str());
        if (out_err) *out_err = "curl init failed";
        return false;
    }
    WriteFileCtx wctx{fd, 0, false};
    XferCtx xctx{progress, cancel_flag};
    HeaderCtx hc;
    std::string url = make_full_url(path_or_url);
    std::string cookie_copy = current_cookie();
    configure_common(curl, timeout_sec, &hc, cookie_copy);
    curl_easy_setopt(curl, CURLOPT_URL, url.c_str());
    curl_easy_setopt(curl, CURLOPT_CONNECTTIMEOUT, 8L);
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, write_file_cb);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &wctx);
    curl_easy_setopt(curl, CURLOPT_NOPROGRESS, 0L);
    curl_easy_setopt(curl, CURLOPT_XFERINFOFUNCTION, xfer_cb);
    curl_easy_setopt(curl, CURLOPT_XFERINFODATA, &xctx);

    CURLcode rc = curl_easy_perform(curl);
    long status = 0;
    curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &status);
    if (out_http_status) *out_http_status = status;
    curl_easy_cleanup(curl);
    sceIoClose(fd);

    if (cancel_flag && cancel_flag->load()) {
        sceIoRemove(tmp_path.c_str());
        if (out_err) *out_err = "已取消下载";
        return false;
    }
    if (rc != CURLE_OK || wctx.io_err || status < 200 || status >= 300) {
        sceIoRemove(tmp_path.c_str());
        if (out_err) {
            if (rc == CURLE_ABORTED_BY_CALLBACK) *out_err = "已取消下载";
            else if (wctx.io_err) *out_err = "写入存储卡失败";
            else if (rc != CURLE_OK) *out_err = curl_easy_strerror(rc);
            else *out_err = "HTTP " + std::to_string(status);
        }
        return false;
    }
    sceIoRemove(dst_path.c_str());
    sceIoRename(tmp_path.c_str(), dst_path.c_str());
    return true;
}

bool net_probe_and_connect(std::string& out_msg) {
    // 1. Try LAN first (fast 2s timeout)
    std::string lan = app_config().lan_url;
    if (!lan.empty()) {
        net_set_base_url(lan);
        HttpResponse r = http_get("/api/auth/status", 2);
        if (r.status == 200) {
            std::lock_guard<std::mutex> lk(g_url_mtx);
            g_using_wan = false;
            out_msg = "已连接内网 LAN";
            return true;
        }
    }
    // 2. Fallback to WAN if configured in ux0:data/NovaVita/config.json
    std::string wan = app_config().wan_url;
    if (!wan.empty()) {
        net_set_base_url(wan);
        HttpResponse r = http_get("/api/auth/status", 5);
        if (r.status == 200) {
            std::lock_guard<std::mutex> lk(g_url_mtx);
            g_using_wan = true;
            out_msg = "已切换外网回源";
            return true;
        }
    }
    net_set_base_url(lan.empty() ? "http://192.168.1.222:8888" : lan);
    out_msg = "无法连接 NovaNAS";
    return false;
}

bool net_login(const std::string& password, std::string& out_err) {
    cJSON* obj = cJSON_CreateObject();
    cJSON_AddStringToObject(obj, "password", password.c_str());
    char* raw = cJSON_PrintUnformatted(obj);
    cJSON_Delete(obj);
    std::string body = raw ? raw : "{}";
    if (raw) std::free(raw);
    HttpResponse r = http_post_json("/api/login", body, 10);
    if (r.ok() && !r.set_cookie.empty()) {
        set_cookie(r.set_cookie);
        config_save();
        return true;
    }
    if (r.status == 401) {
        out_err = "密码错误";
    } else if (!r.error.empty()) {
        out_err = r.error;
    } else {
        out_err = "登录失败 HTTP " + std::to_string(r.status);
    }
    return false;
}

void async_run(std::function<void()> work) {
    std::lock_guard<std::mutex> lk(g_work_mtx);
    g_work_queue.push_back(std::move(work));
}

void async_run_on_main(std::function<void()> fn) {
    std::lock_guard<std::mutex> lk(g_main_mtx);
    g_main_queue.push_back(std::move(fn));
}

void async_drain_main() {
    while (true) {
        std::function<void()> fn;
        {
            std::lock_guard<std::mutex> lk(g_main_mtx);
            if (g_main_queue.empty()) break;
            fn = std::move(g_main_queue.front());
            g_main_queue.pop_front();
        }
        if (fn) fn();
    }
}
