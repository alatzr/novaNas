#include "mod_read.hpp"
#include "config.hpp"
#include "net.hpp"
#include "osk.hpp"

#include <algorithm>
#include <atomic>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <psp2/ctrl.h>
#include <string>
#include <unordered_map>
#include <vector>

#include "cJSON.h"

namespace {

enum class ViewMode { List, Chapters, ComicReader, BookReader };

struct ComicSource {
    std::string key;
    std::string name;
    std::string type;  // "local", "favs", "pica", "jm", "mangadex", "venera"
};

struct ComicItem {
    std::string id;
    std::string title;
    std::string cover_url;
    std::string source_type;
    std::string source_key;
    std::string subtitle;
};

struct ComicChapter {
    std::string id;     // order (pica), pid (jm), chapter_id (md), ep_id (venera), path (local)
    std::string title;
    std::vector<std::string> pages;  // populated directly for local comics
};

struct BookItem {
    std::string id;
    std::string title;
    std::string author;
    std::string format;
    int last_chapter = 0;
    int total_chapters = 1;
};

struct BookChapterMeta {
    int index = 0;
    std::string title;
};

static int g_subtab = 0;  // 0=漫画, 1=书房
static ViewMode g_mode = ViewMode::List;
static bool g_loading = false;
static std::string g_status = "";

// Sources & picker modal (frees L/R for top-bar tab switching!)
static std::vector<ComicSource> g_sources;
static int g_src_idx = 0;
static bool g_src_picker = false;
static int g_src_focus = 0;
static int g_src_scroll = 0;

static int g_comic_focus = 0;
static int g_comic_scroll = 0;
static std::vector<ComicItem> g_comics;
static ComicItem g_cur_comic;
static std::vector<ComicChapter> g_chapters;
static int g_ch_focus = 0;
static int g_ch_scroll = 0;
static std::string g_search_kw;

// Comic reader state
static std::vector<std::string> g_page_urls;
static std::atomic<int> g_page_idx{0};
static std::atomic<uint64_t> g_comic_gen{0};
static int g_ch_idx = 0;
static bool g_comic_hud = false;
static float g_zoom = 1.0f;
static float g_pan_x = 0.0f, g_pan_y = 0.0f;
static std::mutex g_page_mtx;
static std::unordered_map<int, std::string> g_page_bytes;
static std::unordered_map<int, bool> g_page_inflight;
static std::unordered_map<int, std::string> g_page_errors;
static vita2d_texture* g_cur_page_tex = nullptr;
static int g_cur_page_tex_idx = -1;

// Private books state
static std::vector<BookItem> g_books;
static int g_book_focus = 0;
static int g_book_scroll = 0;
static BookItem g_cur_book;
static std::vector<BookChapterMeta> g_book_toc;
static int g_book_ch_idx = 0;
static std::string g_book_ch_title;
static std::vector<std::string> g_book_cur_paras;
static std::vector<std::vector<std::string>> g_book_pages;
static int g_book_page_idx = 0;
static bool g_book_hud = false;
static int g_book_set_focus = 2;  // focused control inside bottom settings panel
static bool g_book_toc_open = false;
static int g_toc_focus = 0;
static int g_toc_scroll = 0;
static bool g_books_loaded = false;
static std::string g_book_err;
static std::string g_book_toc_err;
static std::atomic<uint64_t> g_book_gen{0};
static std::atomic<uint64_t> g_toc_gen{0};

static void clear_comic_reader_tex() {
    if (g_cur_page_tex) {
        ui_defer_free_texture(g_cur_page_tex);
        g_cur_page_tex = nullptr;
    }
    g_cur_page_tex_idx = -1;
}

static void clear_page_cache() {
    g_comic_gen.fetch_add(1);
    clear_comic_reader_tex();
    std::lock_guard<std::mutex> lk(g_page_mtx);
    g_page_bytes.clear();
    g_page_inflight.clear();
    g_page_errors.clear();
}

static std::string json_str(cJSON* obj, const char* key, const char* def = "") {
    cJSON* it = cJSON_GetObjectItem(obj, key);
    if (cJSON_IsString(it) && it->valuestring) return it->valuestring;
    if (cJSON_IsNumber(it)) {
        char buf[32];
        std::snprintf(buf, sizeof(buf), "%.0f", it->valuedouble);
        return buf;
    }
    return def;
}

static std::string psv_img_wrap(const std::string& raw, int w, int h) {
    if (raw.empty()) return "";
    return "/api/psv/img?url=" + url_encode(raw) + "&max_w=" + std::to_string(w) + "&max_h=" + std::to_string(h) + "&q=80";
}

static std::string comic_page_psv_url(const std::string& raw) {
    if (raw.empty()) return "";
    return "/api/psv/img?url=" + url_encode(raw) + "&max_w=960&max_h=1600&q=84";
}

static void prefetch_page(int idx, bool force_retry = false) {
    if (idx < 0 || idx >= static_cast<int>(g_page_urls.size())) return;
    std::string raw_url = g_page_urls[idx];
    uint64_t gen = g_comic_gen.load();
    {
        std::lock_guard<std::mutex> lk(g_page_mtx);
        if (!force_retry && (g_page_bytes.count(idx) || g_page_inflight.count(idx) || g_page_errors.count(idx))) {
            return;
        }
        g_page_errors.erase(idx);
        g_page_inflight[idx] = true;
    }
    async_run([idx, raw_url, gen]() {
        HttpResponse r = http_get(comic_page_psv_url(raw_url), 24);
        std::lock_guard<std::mutex> lk(g_page_mtx);
        if (gen != g_comic_gen.load()) return;
        g_page_inflight.erase(idx);
        bool is_jpeg = r.body.size() > 100 &&
                       static_cast<unsigned char>(r.body[0]) == 0xFF &&
                       static_cast<unsigned char>(r.body[1]) == 0xD8;
        if (r.ok() && is_jpeg) {
            if (g_page_bytes.size() >= 7) {
                int cur_p = g_page_idx.load();
                int farthest = -1, maxd = -1;
                for (auto& kv : g_page_bytes) {
                    int d = std::abs(kv.first - cur_p);
                    if (d > maxd) { maxd = d; farthest = kv.first; }
                }
                if (farthest >= 0) g_page_bytes.erase(farthest);
            }
            g_page_bytes[idx] = std::move(r.body);
        } else {
            g_page_errors[idx] = r.ok() ? "非有效 JPEG 图片"
                                        : (r.error.empty() ? ("HTTP " + std::to_string(r.status)) : r.error);
        }
    });
}

static void ensure_page_and_prefetch() {
    int p = g_page_idx.load();
    prefetch_page(p);
    prefetch_page(p + 1);
    prefetch_page(p + 2);
    prefetch_page(p + 3);
}

static void sync_comic_progress() {
    if (g_cur_comic.id.empty() || g_ch_idx < 0 || g_ch_idx >= static_cast<int>(g_chapters.size())) return;
    cJSON* root = cJSON_CreateObject();
    std::string key;
    if (g_cur_comic.source_type == "mangadex") {
        key = "online:" + g_cur_comic.id;
    } else if (g_cur_comic.source_type == "venera") {
        key = "venera:" + g_cur_comic.source_key + ":" + g_cur_comic.id;
    } else {
        key = g_cur_comic.source_type + ":" + g_cur_comic.id;
    }
    cJSON_AddStringToObject(root, "key", key.c_str());
    cJSON_AddStringToObject(root, "chapter_id", g_chapters[g_ch_idx].id.c_str());
    cJSON_AddStringToObject(root, "chapter_title", g_chapters[g_ch_idx].title.c_str());
    cJSON_AddNumberToObject(root, "page", g_page_idx.load());
    char* raw = cJSON_PrintUnformatted(root);
    cJSON_Delete(root);
    if (!raw) return;
    std::string body(raw);
    std::free(raw);
    async_run([body]() { http_post_json("/api/comics/progress", body, 8); });
}

static void load_comic_sources() {
    g_sources = {
        {"local", "本地漫画", "local"},
        {"favs", "我的收藏", "favs"},
        {"pica", "哔咔 Pica", "pica"},
        {"jm", "禁漫 JM", "jm"},
        {"mangadex", "MangaDex", "mangadex"},
    };
    async_run([]() {
        HttpResponse r = http_get("/api/venera/sources", 10);
        if (!r.ok()) return;
        cJSON* root = cJSON_Parse(r.body.c_str());
        if (!root) return;
        cJSON* arr = cJSON_GetObjectItem(root, "sources");
        std::vector<ComicSource> extra;
        if (cJSON_IsArray(arr)) {
            int n = cJSON_GetArraySize(arr);
            for (int i = 0; i < n; ++i) {
                cJSON* it = cJSON_GetArrayItem(arr, i);
                std::string k = json_str(it, "key");
                std::string nm = json_str(it, "name", k.c_str());
                if (!k.empty()) extra.push_back({k, nm, "venera"});
            }
        }
        cJSON_Delete(root);
        async_run_on_main([extra]() {
            g_sources.resize(5);
            for (auto& s : extra) g_sources.push_back(s);
        });
    });
}

static void fetch_comics_for_source(int sidx, const std::string& kw = "") {
    if (sidx < 0 || sidx >= static_cast<int>(g_sources.size())) return;
    ComicSource src = g_sources[sidx];
    g_loading = true;
    g_status = "加载 " + src.name + " ...";
    tex_cache_clear_failed();
    g_comics.clear();
    g_comic_focus = 0;
    g_comic_scroll = 0;

    async_run([src, kw]() {
        std::string path;
        if (src.type == "local") {
            path = "/api/comics/local";
        } else if (src.type == "favs") {
            path = "/api/comics/favorites";
        } else if (src.type == "pica") {
            path = kw.empty() ? "/api/pica/leaderboard?tt=H24" : ("/api/pica/search?q=" + url_encode(kw) + "&page=1");
        } else if (src.type == "jm") {
            path = kw.empty() ? "/api/jm/rank?time=week&order=view&page=1" : ("/api/jm/search?q=" + url_encode(kw) + "&page=1");
        } else if (src.type == "mangadex") {
            path = "/api/comics/online/search?lang=zh&sort=popular&page=1&q=" + url_encode(kw);
        } else {
            path = kw.empty()
                ? ("/api/venera/explore?key=" + url_encode(src.key) + "&page=1")
                : ("/api/venera/search?key=" + url_encode(src.key) + "&q=" + url_encode(kw) + "&page=1");
        }
        HttpResponse r = http_get(path, 22);
        std::vector<ComicItem> list;
        std::string err;
        if (!r.ok()) {
            err = r.error.empty() ? ("HTTP " + std::to_string(r.status)) : r.error;
        } else {
            cJSON* root = cJSON_Parse(r.body.c_str());
            if (root) {
                cJSON* arr = cJSON_GetObjectItem(root, "books");
                if (!arr) arr = cJSON_GetObjectItem(root, "comics");
                if (cJSON_IsArray(arr)) {
                    int n = cJSON_GetArraySize(arr);
                    for (int i = 0; i < n; ++i) {
                        cJSON* it = cJSON_GetArrayItem(arr, i);
                        ComicItem ci;
                        ci.id = json_str(it, "id");
                        ci.title = json_str(it, "title", "未命名");
                        ci.cover_url = json_str(it, "cover");
                        std::string it_src = json_str(it, "source");
                        if (src.type == "favs" && !it_src.empty()) {
                            if (it_src == "online") ci.source_type = "mangadex";
                            else if (it_src.rfind("venera:", 0) == 0) {
                                ci.source_type = "venera";
                                ci.source_key = it_src.substr(7);
                            } else {
                                ci.source_type = it_src;
                            }
                        } else {
                            ci.source_type = src.type;
                            ci.source_key = src.key;
                        }
                        ci.subtitle = json_str(it, "author");
                        if (ci.subtitle.empty()) {
                            cJSON* cc = cJSON_GetObjectItem(it, "chapters_count");
                            if (cJSON_IsNumber(cc)) ci.subtitle = std::to_string(cc->valueint) + " 话";
                            else ci.subtitle = json_str(it, "status");
                        }
                        if (!ci.id.empty()) list.push_back(std::move(ci));
                    }
                }
                cJSON_Delete(root);
            }
        }
        async_run_on_main([list = std::move(list), err]() mutable {
            g_loading = false;
            g_comics = std::move(list);
            if (!err.empty()) g_status = "加载失败: " + err;
            else g_status = "共 " + std::to_string(g_comics.size()) + " 部作品";
        });
    });
}

static void open_comic_chapter(int idx);

static void fetch_comic_chapters(const ComicItem& ci) {
    g_cur_comic = ci;
    g_chapters.clear();
    g_ch_focus = 0;
    g_ch_scroll = 0;
    g_mode = ViewMode::Chapters;
    g_loading = true;
    g_status = "正在加载章节...";

    async_run([ci]() {
        std::string path;
        if (ci.source_type == "local") {
            path = "/api/comics/local/detail?id=" + url_encode(ci.id);
        } else if (ci.source_type == "pica") {
            path = "/api/pica/chapters?id=" + url_encode(ci.id);
        } else if (ci.source_type == "jm") {
            path = "/api/jm/chapters?id=" + url_encode(ci.id);
        } else if (ci.source_type == "mangadex") {
            path = "/api/comics/online/chapters?lang=zh&id=" + url_encode(ci.id);
        } else {
            path = "/api/venera/detail?key=" + url_encode(ci.source_key) + "&id=" + url_encode(ci.id);
        }
        HttpResponse r = http_get(path, 22);
        std::vector<ComicChapter> chs;
        std::string err;
        if (!r.ok()) {
            err = r.error.empty() ? ("HTTP " + std::to_string(r.status)) : r.error;
        } else {
            cJSON* root = cJSON_Parse(r.body.c_str());
            if (!root) {
                err = "JSON 解析失败";
            } else {
                cJSON* arr = cJSON_GetObjectItem(root, "chapters");
                if (!arr) arr = cJSON_GetObjectItem(root, "eps");
                if (cJSON_IsArray(arr)) {
                    int n = cJSON_GetArraySize(arr);
                    for (int i = 0; i < n; ++i) {
                        cJSON* it = cJSON_GetArrayItem(arr, i);
                        ComicChapter ch;
                        if (ci.source_type == "pica") {
                            // CRITICAL: Pica /pages requires numeric order (e.g. "1"), NOT "<book_id>::1"!
                            ch.id = json_str(it, "order");
                            if (ch.id.empty()) {
                                std::string raw_id = json_str(it, "id");
                                size_t sep = raw_id.rfind("::");
                                ch.id = (sep != std::string::npos) ? raw_id.substr(sep + 2) : raw_id;
                            }
                        } else {
                            ch.id = json_str(it, "id");
                            if (ch.id.empty()) ch.id = json_str(it, "order");
                            if (ch.id.empty()) ch.id = json_str(it, "ep_id");
                            if (ch.id.empty()) ch.id = json_str(it, "photo_id");
                        }
                        ch.title = json_str(it, "title", ("第 " + std::to_string(i + 1) + " 话").c_str());
                        if (ci.source_type == "local") {
                            cJSON* pgs = cJSON_GetObjectItem(it, "pages");
                            if (cJSON_IsArray(pgs)) {
                                int pn = cJSON_GetArraySize(pgs);
                                for (int j = 0; j < pn; ++j) {
                                    cJSON* p = cJSON_GetArrayItem(pgs, j);
                                    if (cJSON_IsString(p) && p->valuestring[0]) ch.pages.push_back(p->valuestring);
                                }
                            }
                        }
                        if (!ch.id.empty() || !ch.pages.empty()) chs.push_back(std::move(ch));
                    }
                } else if (ci.source_type == "local") {
                    // Fallback if a single-archive detail ever returns top-level pages[]
                    cJSON* pgs = cJSON_GetObjectItem(root, "pages");
                    if (cJSON_IsArray(pgs)) {
                        ComicChapter ch;
                        ch.id = ci.id;
                        int pn = cJSON_GetArraySize(pgs);
                        for (int j = 0; j < pn; ++j) {
                            cJSON* p = cJSON_GetArrayItem(pgs, j);
                            if (cJSON_IsString(p) && p->valuestring[0]) ch.pages.push_back(p->valuestring);
                        }
                        ch.title = "全一册 (" + std::to_string(ch.pages.size()) + "P)";
                        if (!ch.pages.empty()) chs.push_back(std::move(ch));
                    }
                }
                cJSON_Delete(root);
            }
        }
        async_run_on_main([chs = std::move(chs), err]() mutable {
            g_loading = false;
            g_chapters = std::move(chs);
            if (!err.empty()) {
                g_status = "章节加载失败: " + err;
            } else if (g_chapters.empty()) {
                g_status = "未获取到章节";
            } else if (g_chapters.size() == 1 && !g_chapters[0].pages.empty()) {
                open_comic_chapter(0);
            } else {
                g_status = "共 " + std::to_string(g_chapters.size()) + " 话";
            }
        });
    });
}

static void open_comic_chapter(int idx) {
    if (idx < 0 || idx >= static_cast<int>(g_chapters.size())) return;
    g_ch_idx = idx;
    ComicItem ci = g_cur_comic;
    ComicChapter ch = g_chapters[idx];
    clear_page_cache();
    g_page_urls.clear();
    g_page_idx = 0;
    g_zoom = 1.0f; g_pan_x = 0; g_pan_y = 0;

    if (!ch.pages.empty()) {
        g_loading = false;
        g_page_urls = ch.pages;
        g_mode = ViewMode::ComicReader;
        ensure_page_and_prefetch();
        sync_comic_progress();
        return;
    }

    g_loading = true;
    g_status = "正在解析图片列表...";
    g_mode = ViewMode::ComicReader;

    async_run([ci, ch]() {
        std::string path;
        if (ci.source_type == "pica") {
            path = "/api/pica/pages?id=" + url_encode(ci.id) + "&order=" + url_encode(ch.id);
        } else if (ci.source_type == "jm") {
            path = "/api/jm/pages?pid=" + url_encode(ch.id);
        } else if (ci.source_type == "mangadex") {
            path = "/api/comics/online/pages?quality=data-saver&chapter_id=" + url_encode(ch.id);
        } else {
            path = "/api/venera/pages?key=" + url_encode(ci.source_key) + "&id=" + url_encode(ci.id) + "&ep=" + url_encode(ch.id);
        }
        HttpResponse r = http_get(path, 24);
        std::vector<std::string> urls;
        std::string err;
        if (!r.ok()) {
            err = r.error.empty() ? ("HTTP " + std::to_string(r.status)) : r.error;
        } else {
            cJSON* root = cJSON_Parse(r.body.c_str());
            if (root) {
                cJSON* arr = cJSON_GetObjectItem(root, "pages");
                if (!arr) arr = cJSON_GetObjectItem(root, "images");
                if (cJSON_IsArray(arr)) {
                    int n = cJSON_GetArraySize(arr);
                    for (int i = 0; i < n; ++i) {
                        cJSON* p = cJSON_GetArrayItem(arr, i);
                        if (cJSON_IsString(p) && p->valuestring[0]) urls.push_back(p->valuestring);
                        else if (cJSON_IsObject(p)) {
                            std::string u = json_str(p, "url");
                            if (!u.empty()) urls.push_back(u);
                        }
                    }
                }
                cJSON_Delete(root);
            }
        }
        async_run_on_main([urls = std::move(urls), err]() mutable {
            g_loading = false;
            g_page_urls = std::move(urls);
            if (g_page_urls.empty()) {
                ui_toast(err.empty() ? "本章无可用图片" : ("解析失败: " + err), C_ERR, 3.0f);
                g_mode = ViewMode::Chapters;
            } else {
                ensure_page_and_prefetch();
                sync_comic_progress();
            }
        });
    });
}

// ---- Private Books ----
static void fetch_books() {
    g_books_loaded = true;
    g_loading = true;
    g_status = "正在扫描书房...";
    async_run([]() {
        HttpResponse r = http_get("/api/books/list", 15);
        std::vector<BookItem> items;
        if (r.ok()) {
            cJSON* root = cJSON_Parse(r.body.c_str());
            if (root) {
                cJSON* arr = cJSON_GetObjectItem(root, "books");
                if (cJSON_IsArray(arr)) {
                    int n = cJSON_GetArraySize(arr);
                    for (int i = 0; i < n; ++i) {
                        cJSON* it = cJSON_GetArrayItem(arr, i);
                        BookItem b;
                        b.id = json_str(it, "id");
                        b.title = json_str(it, "title", json_str(it, "name", "未命名书籍").c_str());
                        b.author = json_str(it, "author");
                        b.format = json_str(it, "format");
                        cJSON* prog = cJSON_GetObjectItem(it, "progress");
                        if (cJSON_IsObject(prog)) {
                            cJSON* ci = cJSON_GetObjectItem(prog, "chapter");
                            if (!cJSON_IsNumber(ci)) ci = cJSON_GetObjectItem(prog, "chapter_index");
                            if (cJSON_IsNumber(ci)) b.last_chapter = std::max(0, ci->valueint);
                        }
                        cJSON* tc = cJSON_GetObjectItem(it, "chapter_count");
                        if (cJSON_IsNumber(tc)) b.total_chapters = std::max(1, tc->valueint);
                        if (!b.id.empty() && b.format != "pdf") items.push_back(std::move(b));
                    }
                }
                cJSON_Delete(root);
            }
        }
        async_run_on_main([items = std::move(items)]() mutable {
            g_loading = false;
            g_books = std::move(items);
            g_book_focus = std::clamp(g_book_focus, 0, std::max(0, static_cast<int>(g_books.size()) - 1));
            g_book_scroll = std::min(g_book_scroll, g_book_focus);
            g_status = "书房共 " + std::to_string(g_books.size()) + " 本书 (EPUB/TXT)";
        });
    });
}

static int book_line_height_for(int fs) {
    int ls = app_config().book_line_space;
    if (ls <= 0) return fs + 6;
    if (ls >= 2) return fs + 16;
    return fs + 11;
}

static std::vector<std::string> fast_wrap_book_para(const std::string& text, int fs, int max_w) {
    std::vector<std::string> lines;
    std::string cur;
    float cur_w = 0.0f;
    const float limit = static_cast<float>(max_w);
    const float w_narrow = fs * 0.34f;
    const float w_ascii = fs * 0.56f;
    const float w_wide = fs * 1.02f;
    size_t i = 0;
    const size_t n = text.size();
    while (i < n) {
        unsigned char c = static_cast<unsigned char>(text[i]);
        if (c == '\r') { i++; continue; }
        if (c == '\n') {
            lines.push_back(std::move(cur));
            cur.clear();
            cur_w = 0.0f;
            i++;
            continue;
        }
        size_t len = 1;
        float adv = w_wide;
        if (c < 0x80) {
            len = 1;
            if (c == ' ' || c == '\t' || c == 'i' || c == 'l' || c == '1' ||
                c == '.' || c == ',' || c == ':' || c == ';' || c == '!' ||
                c == '|' || c == '\'' || c == '`') {
                adv = w_narrow;
            } else if (c == 'W' || c == 'M' || c == '@' || c == '%' || c == '#') {
                adv = fs * 0.82f;
            } else {
                adv = w_ascii;
            }
        } else if ((c & 0xE0) == 0xC0 && i + 1 < n && (static_cast<unsigned char>(text[i + 1]) & 0xC0) == 0x80) {
            len = 2;
        } else if ((c & 0xF0) == 0xE0 && i + 2 < n &&
                   (static_cast<unsigned char>(text[i + 1]) & 0xC0) == 0x80 &&
                   (static_cast<unsigned char>(text[i + 2]) & 0xC0) == 0x80) {
            len = 3;
        } else if ((c & 0xF8) == 0xF0 && i + 3 < n &&
                   (static_cast<unsigned char>(text[i + 1]) & 0xC0) == 0x80 &&
                   (static_cast<unsigned char>(text[i + 2]) & 0xC0) == 0x80 &&
                   (static_cast<unsigned char>(text[i + 3]) & 0xC0) == 0x80) {
            len = 4;
        } else {
            len = 1;
        }
        if (!cur.empty() && cur_w + adv > limit) {
            lines.push_back(std::move(cur));
            cur.assign(text, i, len);
            cur_w = adv;
        } else {
            cur.append(text, i, len);
            cur_w += adv;
        }
        i += len;
    }
    if (!cur.empty() || lines.empty()) lines.push_back(std::move(cur));
    return lines;
}

static void paginate_book_text(const std::vector<std::string>& paras, bool preserve_ratio = false) {
    float old_ratio = 0.0f;
    if (preserve_ratio && g_book_pages.size() > 1) {
        old_ratio = static_cast<float>(g_book_page_idx) / static_cast<float>(g_book_pages.size() - 1);
    }
    g_book_pages.clear();
    int fs = app_config().book_font_size;
    int line_h = book_line_height_for(fs);
    int max_w = SCREEN_W - 108;
    int usable_h = SCREEN_H - 96;
    int lines_per_page = std::max(5, usable_h / line_h);

    std::vector<std::string> page;
    for (const auto& p : paras) {
        auto wrapped = fast_wrap_book_para("　　" + p, fs, max_w);
        for (auto& ln : wrapped) {
            page.push_back(std::move(ln));
            if (static_cast<int>(page.size()) >= lines_per_page) {
                g_book_pages.push_back(std::move(page));
                page.clear();
            }
        }
        if (!page.empty() && static_cast<int>(page.size()) + 1 < lines_per_page) {
            page.emplace_back("");
        }
    }
    if (!page.empty()) g_book_pages.push_back(std::move(page));
    if (g_book_pages.empty()) {
        g_book_pages.push_back({"（本章暂无文字内容，可按 ↓ 切换下一章或点中间打开目录）"});
    }
    if (preserve_ratio) {
        int last = std::max(0, static_cast<int>(g_book_pages.size()) - 1);
        g_book_page_idx = std::clamp(static_cast<int>(old_ratio * last + 0.5f), 0, last);
    }
}

static void sync_book_progress() {
    if (g_cur_book.id.empty()) return;
    cJSON* root = cJSON_CreateObject();
    cJSON_AddStringToObject(root, "id", g_cur_book.id.c_str());
    cJSON_AddNumberToObject(root, "chapter", g_book_ch_idx);
    cJSON_AddNumberToObject(root, "page", g_book_page_idx + 1);
    cJSON_AddStringToObject(root, "chapter_title", g_book_ch_title.c_str());
    double ch_frac = g_book_pages.empty() ? 0.0 : (static_cast<double>(g_book_page_idx + 1) / g_book_pages.size());
    double pct = ((g_book_ch_idx + ch_frac) / std::max(1, g_cur_book.total_chapters)) * 100.0;
    cJSON_AddNumberToObject(root, "percent", std::max(0.0, std::min(100.0, pct)));
    char* raw = cJSON_PrintUnformatted(root);
    cJSON_Delete(root);
    if (!raw) return;
    std::string body(raw);
    std::free(raw);
    async_run([body]() { http_post_json("/api/books/progress", body, 8); });
}

static void load_book_chapter(int idx, bool start_at_end = false, bool auto_skip_empty = false) {
    if (idx < 0) idx = 0;
    uint64_t my_gen = g_book_gen.fetch_add(1) + 1;
    g_book_ch_idx = idx;
    g_loading = true;
    g_book_err.clear();
    g_mode = ViewMode::BookReader;
    std::string bid = g_cur_book.id;
    async_run([bid, idx, start_at_end, auto_skip_empty, my_gen]() {
        std::string url = "/api/psv/book/chapter?id=" + url_encode(bid) + "&index=" + std::to_string(idx);
        if (auto_skip_empty) url += "&skip_empty=1";
        HttpResponse r = http_get(url, 18);
        if (my_gen != g_book_gen.load()) return;
        int cur_idx = idx;
        int total = 1;
        std::string title;
        std::vector<std::string> paras;
        std::string err;

        if (!r.ok()) {
            err = r.error.empty() ? ("HTTP " + std::to_string(r.status)) : r.error;
        } else {
            cJSON* root = cJSON_Parse(r.body.c_str());
            if (!root) {
                err = "章节 JSON 解析失败";
            } else {
                cJSON* ji = cJSON_GetObjectItem(root, "index");
                if (cJSON_IsNumber(ji)) cur_idx = std::max(0, ji->valueint);
                title = json_str(root, "title");
                cJSON* t = cJSON_GetObjectItem(root, "total");
                if (cJSON_IsNumber(t)) total = std::max(1, t->valueint);
                cJSON* pa = cJSON_GetObjectItem(root, "paragraphs");
                if (cJSON_IsArray(pa)) {
                    int n = cJSON_GetArraySize(pa);
                    paras.reserve(static_cast<size_t>(n));
                    for (int i = 0; i < n; ++i) {
                        cJSON* it = cJSON_GetArrayItem(pa, i);
                        if (cJSON_IsString(it) && it->valuestring[0]) paras.emplace_back(it->valuestring);
                    }
                }
                cJSON_Delete(root);
            }
        }

        async_run_on_main([my_gen, cur_idx, title, paras = std::move(paras), total, start_at_end, err]() mutable {
            if (my_gen != g_book_gen.load()) return;
            g_loading = false;
            g_book_ch_idx = cur_idx;
            g_cur_book.total_chapters = total;
            g_book_ch_title = title;
            g_book_err = err;
            if (!err.empty()) {
                g_book_cur_paras.clear();
                g_book_pages = {{"加载失败: " + err + "  (点中间打开菜单或 ○ 返回)"}};
                g_book_page_idx = 0;
            } else {
                g_book_cur_paras = std::move(paras);
                paginate_book_text(g_book_cur_paras, false);
                g_book_page_idx = start_at_end ? std::max(0, static_cast<int>(g_book_pages.size()) - 1) : 0;
                sync_book_progress();
            }
        });
    });
}

static void fetch_book_toc(const std::string& bid) {
    uint64_t my_tgen = g_toc_gen.fetch_add(1) + 1;
    g_book_toc.clear();
    g_book_toc_err.clear();
    async_run([bid, my_tgen]() {
        HttpResponse r = http_get("/api/psv/book/toc?id=" + url_encode(bid), 15);
        if (my_tgen != g_toc_gen.load()) return;
        std::string err;
        std::vector<BookChapterMeta> toc;
        if (!r.ok()) {
            err = r.error.empty() ? ("HTTP " + std::to_string(r.status)) : r.error;
        } else {
            cJSON* root = cJSON_Parse(r.body.c_str());
            if (root) {
                cJSON* arr = cJSON_GetObjectItem(root, "toc");
                if (cJSON_IsArray(arr)) {
                    int n = cJSON_GetArraySize(arr);
                    toc.reserve(static_cast<size_t>(n));
                    for (int i = 0; i < n; ++i) {
                        cJSON* it = cJSON_GetArrayItem(arr, i);
                        BookChapterMeta m;
                        m.index = i;
                        cJSON* ji = cJSON_GetObjectItem(it, "i");
                        if (!cJSON_IsNumber(ji)) ji = cJSON_GetObjectItem(it, "index");
                        if (cJSON_IsNumber(ji)) m.index = ji->valueint;
                        m.title = json_str(it, "t");
                        if (m.title.empty()) m.title = json_str(it, "title", ("第 " + std::to_string(i + 1) + " 章").c_str());
                        toc.push_back(std::move(m));
                    }
                }
                cJSON_Delete(root);
            } else {
                err = "目录 JSON 解析失败";
            }
        }
        async_run_on_main([my_tgen, toc = std::move(toc), err]() mutable {
            if (my_tgen != g_toc_gen.load()) return;
            g_book_toc = std::move(toc);
            g_book_toc_err = std::move(err);
        });
    });
}

static void open_book(const BookItem& b) {
    g_cur_book = b;
    g_book_toc_open = false;
    g_book_hud = false;
    fetch_book_toc(b.id);
    load_book_chapter(b.last_chapter, false, b.last_chapter == 0);
}

static void draw_source_picker(const InputState& in) {
    ui_rect(0, 0, SCREEN_W, SCREEN_H, RGBA8(4, 6, 10, 195));
    ui_card(180, 74, 600, 408, true);
    ui_text(206, 92, C_GOLD, 19, "选择漫画源 (○ 关闭)");
    int total = static_cast<int>(g_sources.size());
    if (in.is_pressed(SCE_CTRL_DOWN) && g_src_focus + 1 < total) g_src_focus++;
    if (in.is_pressed(SCE_CTRL_UP) && g_src_focus > 0) g_src_focus--;
    if (in.is_pressed(SCE_CTRL_RTRIGGER)) g_src_focus = std::min(total - 1, g_src_focus + 6);
    if (in.is_pressed(SCE_CTRL_LTRIGGER)) g_src_focus = std::max(0, g_src_focus - 6);
    if (in.is_pressed(SCE_CTRL_CIRCLE)) { g_src_picker = false; return; }
    if (in.is_pressed(SCE_CTRL_CROSS) && total > 0) {
        g_src_idx = g_src_focus;
        g_src_picker = false;
        g_search_kw.clear();
        fetch_comics_for_source(g_src_idx);
        return;
    }
    constexpr int visible = 7;
    if (g_src_focus < g_src_scroll) g_src_scroll = g_src_focus;
    if (g_src_focus >= g_src_scroll + visible) g_src_scroll = g_src_focus - visible + 1;
    float y = 132;
    for (int i = g_src_scroll; i < std::min(total, g_src_scroll + visible); ++i) {
        bool foc = (i == g_src_focus);
        bool cur = (i == g_src_idx);
        ui_card(206, y, 548, 42, foc);
        ui_text(224, y + 11, cur ? C_OK : (foc ? C_GOLD : C_PEARL), 16,
                (cur ? "● " : "") + g_sources[i].name);
        if (in.hit(206, static_cast<int>(y), 548, 42)) {
            g_src_idx = i;
            g_src_picker = false;
            g_search_kw.clear();
            fetch_comics_for_source(g_src_idx);
            return;
        }
        y += 48;
    }
}

static void draw_comic_list(const InputState& in) {
    ui_rect(18, 62, SCREEN_W - 36, 40, C_GLASS);
    ui_border(18, 62, SCREEN_W - 36, 40, C_BORDER, 1.0f);
    std::string src_label = g_sources.empty() ? "源" : g_sources[g_src_idx].name;
    ui_text(30, 72, C_GOLD, 16, ui_truncate("源: " + src_label + "  [□ 换源]", 16, 390));
    ui_text(440, 72, C_MUTED, 15, g_status);
    ui_button(SCREEN_W - 140, 67, 112, 30, "△ 搜索", false);

    if (g_src_picker) {
        draw_source_picker(in);
        return;
    }

    if ((in.is_pressed(SCE_CTRL_SQUARE) || in.hit(24, 64, 380, 36)) && !g_sources.empty()) {
        g_src_focus = g_src_idx;
        g_src_picker = true;
        return;
    }
    if (in.is_pressed(SCE_CTRL_TRIANGLE) || in.hit(SCREEN_W - 140, 67, 112, 30)) {
        std::string q;
        if (osk_input("搜索漫画关键词", g_search_kw, q, false, 64)) {
            g_search_kw = q;
            fetch_comics_for_source(g_src_idx, q);
        }
    }

    constexpr int cols = 4;
    constexpr int card_w = 216;
    constexpr int card_h = 166;
    constexpr int gap = 16;
    float start_x = 24, start_y = 116;

    if (g_comics.empty() && !g_loading) {
        ui_text_center(0, 260, SCREEN_W, C_MUTED, 18, "暂无内容 · 按 □ 切换漫画源，或按 △ 搜索");
        return;
    }

    int total = static_cast<int>(g_comics.size());
    if (in.is_pressed(SCE_CTRL_RIGHT) && g_comic_focus + 1 < total) g_comic_focus++;
    if (in.is_pressed(SCE_CTRL_LEFT) && g_comic_focus > 0) g_comic_focus--;
    if (in.is_pressed(SCE_CTRL_DOWN) && g_comic_focus + cols < total) g_comic_focus += cols;
    if (in.is_pressed(SCE_CTRL_UP) && g_comic_focus - cols >= 0) g_comic_focus -= cols;
    if (in.is_pressed(SCE_CTRL_CROSS) && g_comic_focus >= 0 && g_comic_focus < total) {
        fetch_comic_chapters(g_comics[g_comic_focus]);
        return;
    }

    int row = g_comic_focus / cols;
    if (row < g_comic_scroll) g_comic_scroll = row;
    if (row >= g_comic_scroll + 2) g_comic_scroll = row - 1;

    int first = g_comic_scroll * cols;
    int last = std::min(total, first + cols * 2);
    for (int i = first; i < last; ++i) {
        int r = (i - first) / cols;
        int c = (i - first) % cols;
        float x = start_x + c * (card_w + gap);
        float y = start_y + r * (card_h + 14);
        bool foc = (i == g_comic_focus);
        ui_card(x, y, card_w, card_h, foc);
        const auto& ci = g_comics[i];
        ui_rect(x + 8, y + 8, 92, 132, RGBA8(30, 36, 52, 255));
        if (!ci.cover_url.empty()) {
            std::string ckey = "c:" + ci.source_type + ":" + ci.source_key + ":" + ci.id;
            vita2d_texture* tex = tex_cache_get(ckey, psv_img_wrap(ci.cover_url, 180, 260));
            if (tex) {
                float tw = vita2d_texture_get_width(tex);
                float th = vita2d_texture_get_height(tex);
                float sc = std::min(92.0f / tw, 132.0f / th);
                vita2d_draw_texture_scale(tex, x + 8 + (92 - tw * sc) * 0.5f,
                                          y + 8 + (132 - th * sc) * 0.5f, sc, sc);
            }
        }
        auto lines = ui_wrap_utf8(ci.title, 15, card_w - 114);
        for (size_t li = 0; li < std::min<size_t>(3, lines.size()); ++li) {
            ui_text(x + 108, y + 14 + li * 21, foc ? C_GOLD : C_PEARL, 15, lines[li]);
        }
        if (!ci.subtitle.empty()) {
            ui_text(x + 108, y + 116, C_MUTED, 13, ui_truncate(ci.subtitle, 13, card_w - 116));
        }
        if (in.hit(static_cast<int>(x), static_cast<int>(y), card_w, card_h)) {
            g_comic_focus = i;
            fetch_comic_chapters(ci);
            return;
        }
    }
    ui_text(24, SCREEN_H - 30, C_MUTED, 14, "× 打开  |  □ 换源  |  △ 搜索  |  Select 切到书房  |  L/R 切顶部栏目");
}

static void draw_book_list(const InputState& in) {
    if (!g_books_loaded) fetch_books();
    ui_text(24, 68, C_GOLD, 18, "私人书房 (EPUB / TXT)");
    ui_text(300, 70, C_MUTED, 15, g_status);
    ui_button(SCREEN_W - 140, 64, 112, 30, "△ 刷新", false);
    if (in.is_pressed(SCE_CTRL_TRIANGLE) || in.hit(SCREEN_W - 140, 64, 112, 30)) fetch_books();

    if (g_books.empty() && !g_loading) {
        ui_text_center(0, 260, SCREEN_W, C_MUTED, 18, "书房暂无 EPUB/TXT 电子书");
        return;
    }

    int total = static_cast<int>(g_books.size());
    if (in.is_pressed(SCE_CTRL_DOWN) && g_book_focus + 1 < total) g_book_focus++;
    if (in.is_pressed(SCE_CTRL_UP) && g_book_focus > 0) g_book_focus--;
    if (in.is_pressed(SCE_CTRL_CROSS) && g_book_focus >= 0 && g_book_focus < total) {
        open_book(g_books[g_book_focus]);
        return;
    }

    constexpr int visible = 7;
    if (g_book_focus < g_book_scroll) g_book_scroll = g_book_focus;
    if (g_book_focus >= g_book_scroll + visible) g_book_scroll = g_book_focus - visible + 1;

    float y = 108;
    for (int i = g_book_scroll; i < std::min(total, g_book_scroll + visible); ++i) {
        bool foc = (i == g_book_focus);
        ui_card(24, y, SCREEN_W - 48, 50, foc);
        const auto& b = g_books[i];
        ui_text(42, y + 14, foc ? C_GOLD : C_PEARL, 18, ui_truncate(b.title, 18, 560));
        std::string info = b.author + (b.author.empty() ? "" : " · ") + b.format + " · 第" + std::to_string(b.last_chapter + 1) + "/" + std::to_string(b.total_chapters) + "章";
        ui_text(610, y + 16, C_MUTED, 14, ui_truncate(info, 14, 310));
        if (in.hit(24, static_cast<int>(y), SCREEN_W - 48, 50)) {
            ui_consume_touch();
            g_book_focus = i;
            open_book(b);
            return;
        }
        y += 58;
    }
    ui_text(24, SCREEN_H - 30, C_MUTED, 14, "× 开始阅读  |  Select 切到漫画  |  △ 刷新  |  L/R 切顶部栏目");
}

static void draw_chapters(const InputState& in) {
    ui_text(24, 66, C_GOLD, 20, ui_truncate(g_cur_comic.title, 20, 700));
    ui_text(24, 96, C_MUTED, 14, g_status + "  (○ 返回  |  L/R 快速翻页)");
    if (in.is_pressed(SCE_CTRL_CIRCLE)) {
        g_mode = ViewMode::List;
        return;
    }
    int total = static_cast<int>(g_chapters.size());
    if (total == 0) return;

    if (in.is_pressed(SCE_CTRL_DOWN) && g_ch_focus + 1 < total) g_ch_focus++;
    if (in.is_pressed(SCE_CTRL_UP) && g_ch_focus > 0) g_ch_focus--;
    if (in.is_pressed(SCE_CTRL_RTRIGGER)) g_ch_focus = std::min(total - 1, g_ch_focus + 8);
    if (in.is_pressed(SCE_CTRL_LTRIGGER)) g_ch_focus = std::max(0, g_ch_focus - 8);
    if (in.is_pressed(SCE_CTRL_CROSS)) {
        open_comic_chapter(g_ch_focus);
        return;
    }

    constexpr int visible = 8;
    if (g_ch_focus < g_ch_scroll) g_ch_scroll = g_ch_focus;
    if (g_ch_focus >= g_ch_scroll + visible) g_ch_scroll = g_ch_focus - visible + 1;

    float y = 128;
    for (int i = g_ch_scroll; i < std::min(total, g_ch_scroll + visible); ++i) {
        bool foc = (i == g_ch_focus);
        ui_card(24, y, SCREEN_W - 48, 42, foc);
        ui_text(40, y + 11, foc ? C_GOLD : C_PEARL, 16, ui_truncate(g_chapters[i].title, 16, SCREEN_W - 100));
        if (in.hit(24, static_cast<int>(y), SCREEN_W - 48, 42)) {
            open_comic_chapter(i);
            return;
        }
        y += 48;
    }
}

static void draw_comic_reader(const InputState& in) {
    ui_rect(0, 0, SCREEN_W, SCREEN_H, C_BG_VOID);

    // One-handed rule: BOTH L AND R advance FORWARD; D-pad Left goes BACKWARD
    bool next_page = in.is_pressed(SCE_CTRL_LTRIGGER) || in.is_pressed(SCE_CTRL_RTRIGGER) || in.is_pressed(SCE_CTRL_RIGHT);
    bool prev_page = in.is_pressed(SCE_CTRL_LEFT);
    if (in.is_pressed(SCE_CTRL_SQUARE)) {
        app_config().night_dim = !app_config().night_dim;
        config_save();
        ui_toast(app_config().night_dim ? "已开启夜间护眼" : "已关闭夜间护眼");
    }
    if (in.is_pressed(SCE_CTRL_TRIANGLE)) g_comic_hud = !g_comic_hud;
    if (in.is_pressed(SCE_CTRL_CIRCLE)) {
        clear_page_cache();
        g_mode = (g_chapters.size() <= 1) ? ViewMode::List : ViewMode::Chapters;
        return;
    }

    if (next_page && !g_page_urls.empty()) {
        if (g_page_idx + 1 < static_cast<int>(g_page_urls.size())) {
            g_page_idx++;
            g_pan_x = 0; g_pan_y = 0;
            ensure_page_and_prefetch();
            sync_comic_progress();
        } else if (g_ch_idx + 1 < static_cast<int>(g_chapters.size())) {
            ui_toast("进入下一话", C_GOLD);
            open_comic_chapter(g_ch_idx + 1);
            return;
        } else {
            ui_toast("已经是最后一页", C_MUTED);
        }
    } else if (prev_page && !g_page_urls.empty()) {
        if (g_page_idx > 0) {
            g_page_idx--;
            g_pan_x = 0; g_pan_y = 0;
            ensure_page_and_prefetch();
            sync_comic_progress();
        } else {
            ui_toast("已经是第一页", C_MUTED);
        }
    }

    if (std::abs(in.ry) > 0.25f) {
        g_zoom = std::max(1.0f, std::min(2.6f, g_zoom - in.ry * 0.03f));
    }
    g_pan_x -= in.lx * 10.0f;
    g_pan_y -= in.ly * 10.0f;

    std::string page_err;
    int cur_p = g_page_idx.load();
    if (g_cur_page_tex_idx != cur_p) {
        std::string bytes;
        {
            std::lock_guard<std::mutex> lk(g_page_mtx);
            auto it = g_page_bytes.find(cur_p);
            if (it != g_page_bytes.end()) bytes = it->second;
            else {
                auto eit = g_page_errors.find(cur_p);
                if (eit != g_page_errors.end()) page_err = eit->second;
            }
        }
        if (!bytes.empty()) {
            clear_comic_reader_tex();
            g_cur_page_tex = vita2d_load_JPEG_buffer(bytes.data(), bytes.size());
            g_cur_page_tex_idx = cur_p;
            if (!g_cur_page_tex) {
                std::lock_guard<std::mutex> lk(g_page_mtx);
                g_page_errors[cur_p] = "JPEG 解码失败";
                g_page_bytes.erase(cur_p);
            }
        }
    }

    if (g_cur_page_tex && g_cur_page_tex_idx == cur_p) {
        float tw = vita2d_texture_get_width(g_cur_page_tex);
        float th = vita2d_texture_get_height(g_cur_page_tex);
        float base_sc = std::min(SCREEN_W / tw, SCREEN_H / th);
        float sc = base_sc * g_zoom;
        float dw = tw * sc;
        float dh = th * sc;
        float max_px = std::max(0.0f, (dw - SCREEN_W) * 0.5f);
        float max_py = std::max(0.0f, (dh - SCREEN_H) * 0.5f);
        g_pan_x = std::max(-max_px, std::min(max_px, g_pan_x));
        g_pan_y = std::max(-max_py, std::min(max_py, g_pan_y));
        float dx = (SCREEN_W - dw) * 0.5f + g_pan_x;
        float dy = (SCREEN_H - dh) * 0.5f + g_pan_y;
        vita2d_draw_texture_scale(g_cur_page_tex, dx, dy, sc, sc);
    } else if (!page_err.empty()) {
        ui_text_center(0, 232, SCREEN_W, C_ERR, 19, "第 " + std::to_string(g_page_idx + 1) + " 页加载失败: " + page_err);
        ui_text_center(0, 268, SCREEN_W, C_GOLD, 16, "按 × 重试当前页  |  按 ○ 返回章节");
        if (in.is_pressed(SCE_CTRL_CROSS)) {
            prefetch_page(g_page_idx, true);
        }
    } else {
        ui_text_center(0, 250, SCREEN_W, C_GOLD, 19,
                       g_loading ? "正在解析章节..." : ("正在加载第 " + std::to_string(g_page_idx + 1) + " 页..."));
    }

    ui_draw_night_dim(app_config().night_dim);

    if (g_comic_hud) {
        ui_rect(0, 0, SCREEN_W, 44, RGBA8(11, 13, 19, 220));
        ui_text(18, 12, C_PEARL, 16, ui_truncate(g_cur_comic.title, 16, 620));
        std::string pg = std::to_string(g_page_idx + 1) + " / " + std::to_string(g_page_urls.size());
        ui_text(SCREEN_W - 120, 12, C_GOLD, 16, pg);
        ui_rect(0, SCREEN_H - 40, SCREEN_W, 40, RGBA8(11, 13, 19, 220));
        ui_text_center(0, SCREEN_H - 29, SCREEN_W, C_MUTED, 14,
                       "L/R/→ 下一页 (单手友好)  |  ← 上一页  |  左摇杆平移  右摇杆缩放  |  □ 护眼  |  ○ 返回");
    } else if (!g_page_urls.empty()) {
        std::string pg = std::to_string(g_page_idx + 1) + "/" + std::to_string(g_page_urls.size());
        ui_rect(SCREEN_W - 86, SCREEN_H - 28, 78, 22, RGBA8(11, 13, 19, 175));
        ui_text_center(SCREEN_W - 86, SCREEN_H - 24, 78, C_GOLD, 13, pg);
    }
}

static void apply_book_font_delta(int delta) {
    int ns = std::clamp(app_config().book_font_size + delta, 16, 26);
    if (ns == app_config().book_font_size) return;
    app_config().book_font_size = ns;
    config_save();
    if (!g_book_cur_paras.empty()) paginate_book_text(g_book_cur_paras, true);
}

static void apply_book_line_space(int ls) {
    app_config().book_line_space = std::clamp(ls, 0, 2);
    config_save();
    if (!g_book_cur_paras.empty()) paginate_book_text(g_book_cur_paras, true);
}

static void apply_book_theme(int th) {
    app_config().book_theme = std::clamp(th, 0, 2);
    config_save();
}

static void draw_book_toc(const InputState& in) {
    ui_rect(0, 0, SCREEN_W, SCREEN_H, RGBA8(4, 6, 10, 210));
    ui_card(96, 46, 768, 452, true);
    ui_text(120, 62, C_GOLD, 19, ui_truncate("目录 · " + g_cur_book.title, 19, 430));
    ui_button(564, 56, 88, 32, "上10章", false);
    ui_button(660, 56, 88, 32, "下10章", false);
    ui_button(756, 56, 88, 32, "× 关闭", false);

    int total = static_cast<int>(g_book_toc.size());
    if (in.hit(564, 56, 88, 32)) { ui_consume_touch(); g_toc_focus = std::max(0, g_toc_focus - 10); }
    if (in.hit(660, 56, 88, 32)) { ui_consume_touch(); g_toc_focus = std::min(std::max(0, total - 1), g_toc_focus + 10); }
    if (in.hit(756, 56, 88, 32) || in.is_pressed(SCE_CTRL_CIRCLE) || in.is_pressed(SCE_CTRL_TRIANGLE)) {
        ui_consume_touch();
        g_book_toc_open = false;
        return;
    }

    if (total == 0) {
        std::string msg = g_book_toc_err.empty() ? "目录加载中... (点 × 关闭或按 ○ 返回)" : ("目录加载失败: " + g_book_toc_err);
        ui_text_center(96, 250, 768, g_book_toc_err.empty() ? C_MUTED : C_ERR, 16, msg);
        return;
    }
    if (in.is_pressed(SCE_CTRL_DOWN) && g_toc_focus + 1 < total) g_toc_focus++;
    if (in.is_pressed(SCE_CTRL_UP) && g_toc_focus > 0) g_toc_focus--;
    if (in.is_pressed(SCE_CTRL_RTRIGGER)) g_toc_focus = std::min(total - 1, g_toc_focus + 10);
    if (in.is_pressed(SCE_CTRL_LTRIGGER)) g_toc_focus = std::max(0, g_toc_focus - 10);
    if (in.is_pressed(SCE_CTRL_CROSS)) {
        g_book_toc_open = false;
        load_book_chapter(g_book_toc[g_toc_focus].index);
        return;
    }

    constexpr int visible = 8;
    if (g_toc_focus < g_toc_scroll) g_toc_scroll = g_toc_focus;
    if (g_toc_focus >= g_toc_scroll + visible) g_toc_scroll = g_toc_focus - visible + 1;

    float y = 104;
    for (int i = g_toc_scroll; i < std::min(total, g_toc_scroll + visible); ++i) {
        bool foc = (i == g_toc_focus);
        bool cur = (g_book_toc[i].index == g_book_ch_idx);
        ui_card(120, y, 720, 40, foc);
        ui_text(138, y + 10, cur ? C_OK : (foc ? C_GOLD : C_PEARL), 15,
                ui_truncate((cur ? "▶ " : "") + g_book_toc[i].title, 15, 670));
        if (in.hit(120, static_cast<int>(y), 720, 40)) {
            ui_consume_touch();
            g_toc_focus = i;
            g_book_toc_open = false;
            load_book_chapter(g_book_toc[i].index);
            return;
        }
        y += 45;
    }
    ui_text_center(96, 470, 768, C_MUTED, 13, "点选 / × 跳转  |  L/R ±10章  |  ○ 返回阅读  (共 " + std::to_string(total) + " 章)");
}

static void draw_book_reader(const InputState& in) {
    // 3 cohesive reading themes
    unsigned int bg_col = C_BG_VOID;
    unsigned int txt_col = RGBA8(236, 232, 223, 255);
    unsigned int meta_col = C_MUTED;
    unsigned int acc_col = C_GOLD;
    int th = app_config().book_theme;
    if (th == 1) {  // Warm Parchment
        bg_col = RGBA8(243, 234, 216, 255);
        txt_col = RGBA8(44, 36, 27, 255);
        meta_col = RGBA8(125, 107, 87, 255);
        acc_col = RGBA8(140, 90, 43, 255);
    } else if (th == 2) {  // Eye-Care Sage
        bg_col = RGBA8(27, 38, 32, 255);
        txt_col = RGBA8(205, 219, 208, 255);
        meta_col = RGBA8(127, 153, 135, 255);
        acc_col = RGBA8(138, 201, 156, 255);
    }
    if (app_config().night_dim) {
        txt_col = (th == 1) ? RGBA8(105, 86, 62, 255) : RGBA8(178, 166, 144, 255);
    }

    ui_rect(0, 0, SCREEN_W, SCREEN_H, bg_col);

    if (g_book_toc_open) {
        draw_book_toc(in);
        return;
    }

    auto go_next_page = [&]() {
        if (g_book_pages.empty()) return;
        if (g_book_page_idx + 1 < static_cast<int>(g_book_pages.size())) {
            g_book_page_idx++;
            sync_book_progress();
        } else if (g_book_ch_idx + 1 < g_cur_book.total_chapters) {
            load_book_chapter(g_book_ch_idx + 1);
        } else {
            ui_toast("已是全书最后一页", C_MUTED);
        }
    };
    auto go_prev_page = [&]() {
        if (g_book_pages.empty()) return;
        if (g_book_page_idx > 0) {
            g_book_page_idx--;
            sync_book_progress();
        } else if (g_book_ch_idx > 0) {
            load_book_chapter(g_book_ch_idx - 1, true);
        } else {
            ui_toast("已是全书第一页", C_MUTED);
        }
    };

    // Draw text page first (so HUD overlays cleanly on top)
    if (g_loading) {
        ui_text_center(0, 250, SCREEN_W, acc_col, 19, "正在极速加载章节...");
    } else {
        ui_text(52, 16, meta_col, 13, ui_truncate(g_book_ch_title.empty() ? g_cur_book.title : g_book_ch_title, 13, 600));
        std::string meta = "第 " + std::to_string(g_book_ch_idx + 1) + "/" + std::to_string(g_cur_book.total_chapters) +
                           " 章 · " + std::to_string(g_book_page_idx + 1) + "/" + std::to_string(std::max<size_t>(1, g_book_pages.size()));
        int mw = ui_text_width(13, meta);
        ui_text(SCREEN_W - 54 - mw, 16, acc_col, 13, meta);

        if (g_book_page_idx >= 0 && g_book_page_idx < static_cast<int>(g_book_pages.size())) {
            int fs = app_config().book_font_size;
            int line_h = book_line_height_for(fs);
            float y = 50;
            for (const auto& ln : g_book_pages[g_book_page_idx]) {
                if (!ln.empty()) ui_text(54, y, txt_col, fs, ln);
                y += line_h;
            }
        }
        // Minimal bottom reading progress hairline
        float ch_p = g_book_pages.empty() ? 0.0f : (static_cast<float>(g_book_page_idx + 1) / g_book_pages.size());
        ui_rect(54, SCREEN_H - 12, SCREEN_W - 108, 2, RGBA8(141, 150, 168, 55));
        ui_rect(54, SCREEN_H - 12, (SCREEN_W - 108) * ch_p, 2, acc_col);
    }

    if (g_book_hud) {
        // Frosted-glass Top Bar
        ui_rect(0, 0, SCREEN_W, 52, RGBA8(12, 15, 22, 240));
        ui_rect(0, 51, SCREEN_W, 1, C_GOLD_DIM);
        ui_button(16, 9, 132, 34, "< 返回书架", g_book_set_focus == 12);
        ui_text_center(160, 15, SCREEN_W - 320, C_PEARL, 16, ui_truncate(g_cur_book.title, 16, 620));
        ui_button(SCREEN_W - 134, 9, 118, 34, "目录列表", g_book_set_focus == 11);

        // Frosted-glass Bottom Control Sheet
        ui_rect(0, 344, SCREEN_W, 200, RGBA8(12, 15, 22, 244));
        ui_rect(0, 344, SCREEN_W, 2, C_GOLD_DIM);

        // Row 1: Chapter nav & progress
        ui_button(28, 360, 132, 36, "上一章", g_book_set_focus == 0);
        float tot_ch = static_cast<float>(std::max(1, g_cur_book.total_chapters));
        float pct = std::min(1.0f, (g_book_ch_idx + 1) / tot_ch);
        ui_rect(178, 375, 604, 6, RGBA8(255, 255, 255, 24));
        ui_rect(178, 375, 604 * pct, 6, C_GOLD);
        std::string ch_info = "第 " + std::to_string(g_book_ch_idx + 1) + " / " + std::to_string(g_cur_book.total_chapters) +
                              " 章   ·   第 " + std::to_string(g_book_page_idx + 1) + "/" + std::to_string(std::max<size_t>(1, g_book_pages.size())) + " 页";
        ui_text_center(178, 355, 604, C_GOLD, 13, ch_info);
        ui_button(800, 360, 132, 36, "下一章", g_book_set_focus == 1);

        // Row 2: Font size & Line spacing
        ui_text(30, 418, C_MUTED, 14, "字号");
        ui_button(78, 409, 76, 36, "A-", g_book_set_focus == 2);
        ui_text_center(158, 417, 72, C_GOLD, 16, std::to_string(app_config().book_font_size) + "px");
        ui_button(234, 409, 76, 36, "A+", g_book_set_focus == 3);

        ui_text(410, 418, C_MUTED, 14, "行距");
        const char* ls_names[3] = {"紧凑", "适中", "宽松"};
        for (int i = 0; i < 3; ++i) {
            bool act = (app_config().book_line_space == i);
            ui_button(462 + i * 116, 409, 106, 36, ls_names[i], g_book_set_focus == (4 + i), act);
        }

        // Row 3: Reading Themes & Quick Actions
        ui_text(30, 470, C_MUTED, 14, "主题");
        const char* th_names[3] = {"黑曜石", "暖羊皮", "护眼绿"};
        for (int i = 0; i < 3; ++i) {
            bool act = (app_config().book_theme == i);
            ui_button(78 + i * 118, 461, 108, 36, th_names[i], g_book_set_focus == (7 + i), act);
        }
        ui_button(462, 461, 114, 36, "上一页", g_book_set_focus == 10);
        ui_button(586, 461, 164, 36, app_config().night_dim ? "暗屏护眼: 开" : "暗屏护眼: 关", false, app_config().night_dim);
        ui_button(760, 461, 172, 36, "目录列表", false);

        ui_text_center(0, 514, SCREEN_W, RGBA8(141, 150, 168, 175), 12,
                       "阅读手势: 点左右边缘 / L / R 下一页  ·  左往右滑 / ← 上一页  ·  点中间 菜单");

        // Touch handlers inside HUD
        if (in.hit(16, 9, 132, 34)) { ui_consume_touch(); g_book_hud = false; g_mode = ViewMode::List; return; }
        if (in.hit(SCREEN_W - 134, 9, 118, 34) || in.hit(760, 461, 172, 36)) {
            ui_consume_touch();
            g_toc_focus = std::min(std::max(0, g_book_ch_idx), std::max(0, static_cast<int>(g_book_toc.size()) - 1));
            g_toc_scroll = std::max(0, g_toc_focus - 3);
            g_book_hud = false;
            g_book_toc_open = true;
            return;
        }
        if (in.hit(28, 360, 132, 36) && !g_loading && g_book_ch_idx > 0) { ui_consume_touch(); load_book_chapter(g_book_ch_idx - 1); return; }
        if (in.hit(800, 360, 132, 36) && !g_loading && g_book_ch_idx + 1 < g_cur_book.total_chapters) { ui_consume_touch(); load_book_chapter(g_book_ch_idx + 1); return; }
        if (in.hit(78, 409, 76, 36)) { ui_consume_touch(); apply_book_font_delta(-2); return; }
        if (in.hit(234, 409, 76, 36)) { ui_consume_touch(); apply_book_font_delta(2); return; }
        for (int i = 0; i < 3; ++i) {
            if (in.hit(462 + i * 116, 409, 106, 36)) { ui_consume_touch(); apply_book_line_space(i); return; }
            if (in.hit(78 + i * 118, 461, 108, 36)) { ui_consume_touch(); apply_book_theme(i); return; }
        }
        if (in.hit(462, 461, 114, 36) && !g_loading) { ui_consume_touch(); go_prev_page(); return; }
        if (in.hit(586, 461, 164, 36)) { ui_consume_touch(); app_config().night_dim = !app_config().night_dim; config_save(); return; }
        if (in.is_tap && in.touch_release_y >= 52 && in.touch_release_y < 344) {
            g_book_hud = false;
            return;
        }

        // Hardware D-pad / Cross inside HUD
        if (in.is_pressed(SCE_CTRL_RIGHT)) g_book_set_focus = (g_book_set_focus + 1) % 13;
        if (in.is_pressed(SCE_CTRL_LEFT)) g_book_set_focus = (g_book_set_focus + 12) % 13;
        if (in.is_pressed(SCE_CTRL_CIRCLE) || in.is_pressed(SCE_CTRL_TRIANGLE)) { g_book_hud = false; return; }
        if (in.is_pressed(SCE_CTRL_CROSS)) {
            switch (g_book_set_focus) {
                case 0: if (g_book_ch_idx > 0) load_book_chapter(g_book_ch_idx - 1); break;
                case 1: if (g_book_ch_idx + 1 < g_cur_book.total_chapters) load_book_chapter(g_book_ch_idx + 1); break;
                case 2: apply_book_font_delta(-2); break;
                case 3: apply_book_font_delta(2); break;
                case 4: apply_book_line_space(0); break;
                case 5: apply_book_line_space(1); break;
                case 6: apply_book_line_space(2); break;
                case 7: apply_book_theme(0); break;
                case 8: apply_book_theme(1); break;
                case 9: apply_book_theme(2); break;
                case 10: go_prev_page(); break;
                case 11:
                    g_toc_focus = std::min(std::max(0, g_book_ch_idx), std::max(0, static_cast<int>(g_book_toc.size()) - 1));
                    g_toc_scroll = std::max(0, g_toc_focus - 3);
                    g_book_hud = false;
                    g_book_toc_open = true;
                    break;
                case 12: g_book_hud = false; g_mode = ViewMode::List; break;
            }
        }
        return;
    }

    // Pure reading mode: hardware buttons + one-handed touch zones + swipe
    bool next_p = in.is_pressed(SCE_CTRL_LTRIGGER) || in.is_pressed(SCE_CTRL_RTRIGGER) || in.is_pressed(SCE_CTRL_RIGHT) || in.swipe_left;
    bool prev_p = in.is_pressed(SCE_CTRL_LEFT) || in.swipe_right;

    if (in.is_tap) {
        if (in.touch_release_x >= 336 && in.touch_release_x < 624) {
            g_book_hud = true;
            return;
        }
        // One-handed thumb friendly: tapping EITHER left edge OR right edge turns NEXT PAGE!
        next_p = true;
    }

    if (in.is_pressed(SCE_CTRL_SQUARE)) {
        apply_book_theme((app_config().book_theme + 1) % 3);
        const char* names[3] = {"黑曜石", "暖羊皮", "护眼绿"};
        ui_toast(std::string("主题: ") + names[app_config().book_theme], C_GOLD, 1.5f);
    }
    if (in.is_pressed(SCE_CTRL_TRIANGLE)) {
        g_book_hud = true;
        return;
    }
    if (in.is_pressed(SCE_CTRL_CIRCLE)) {
        g_mode = ViewMode::List;
        return;
    }
    if (g_loading) return;
    if (in.is_pressed(SCE_CTRL_DOWN) && g_book_ch_idx + 1 < g_cur_book.total_chapters) {
        load_book_chapter(g_book_ch_idx + 1);
        return;
    }
    if (in.is_pressed(SCE_CTRL_UP) && g_book_ch_idx > 0) {
        load_book_chapter(g_book_ch_idx - 1);
        return;
    }

    if (next_p) go_next_page();
    else if (prev_p) go_prev_page();
}

}  // namespace

void mod_read_init() {
    load_comic_sources();
    fetch_comics_for_source(0);
}

bool mod_read_is_fullscreen() {
    return g_mode == ViewMode::ComicReader || g_mode == ViewMode::BookReader;
}

bool mod_read_wants_lr() {
    return g_mode != ViewMode::List || g_src_picker;
}

void mod_read_update_draw(const InputState& in) {
    if (g_mode == ViewMode::ComicReader) {
        draw_comic_reader(in);
        return;
    }
    if (g_mode == ViewMode::BookReader) {
        draw_book_reader(in);
        return;
    }
    if (g_mode == ViewMode::Chapters) {
        draw_chapters(in);
        return;
    }
    if (in.is_pressed(SCE_CTRL_SELECT) && !g_src_picker) {
        g_subtab = 1 - g_subtab;
    }
    if (g_subtab == 0) draw_comic_list(in);
    else draw_book_list(in);
}
