#include "mod_media.hpp"
#include "config.hpp"
#include "net.hpp"
#include "osk.hpp"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <malloc.h>
#include <memory>
#include <mutex>
#include <psp2/audioout.h>
#include <psp2/avplayer.h>
#include <psp2/ctrl.h>
#include <psp2/gxm.h>
#include <psp2/io/dirent.h>
#include <psp2/io/fcntl.h>
#include <psp2/io/stat.h>
#include <psp2/kernel/processmgr.h>
#include <psp2/kernel/sysmem.h>
#include <psp2/kernel/threadmgr.h>
#include <psp2/power.h>
#include <psp2/sysmodule.h>
#include <string>
#include <unordered_map>
#include <vector>

#include "cJSON.h"
#include "dr_flac.h"
#include "dr_mp3.h"

namespace {

struct VideoSource {
    std::string key;
    std::string name;
    std::string api_kind;  // "maccms", "kazumi", "ext_module", "drama_native", "drama_cms"
    std::string badge;
    bool adult = false;
};

struct SourceCategory {
    std::string id;
    std::string name;
};

struct MediaItem {
    std::string id;
    std::string raw_source_id;  // ext_module sourceId (without "<source>:" prefix)
    std::string source;
    std::string source_name;
    std::string api_kind;       // "maccms", "kazumi", "ext_module", "drama"
    std::string title;
    std::string cover;
    std::string subtitle;
    std::string kind;           // "anime" or "drama"
};

struct EpisodeItem {
    std::string title;
    std::string url;
    std::string raw_page;
    std::string vid;
    std::string raw_chapter_json;
    int ep_index = 0;
    bool need_resolve = false;
};

struct PlayLine {
    std::string name;
    bool is_m3u8 = false;
    std::vector<EpisodeItem> episodes;
};

struct TrackItem {
    std::string id;
    std::string path;
    std::string title;
    std::string artist;
    std::string cover;
    bool is_ncm = false;
};

struct LyricLine {
    float time = 0.0f;
    std::string text;
};

static int g_subtab = 0;  // 0=番剧/影视, 1=短剧, 2=无损音乐
static int g_focus = 0;
static int g_scroll = 0;
static bool g_in_episodes = false;
static std::string g_status = "";

static std::vector<MediaItem> g_anime_list;
static std::vector<MediaItem> g_drama_list;
static MediaItem g_cur_media;
static std::vector<PlayLine> g_media_lines;
static int g_cur_line_idx = 0;
static std::vector<EpisodeItem> g_episodes;
static bool g_anime_loaded = false;
static bool g_drama_loaded = false;

// Video & Anime sources + pagination + category cache
static std::vector<VideoSource> g_anime_sources;
static int g_anime_src_idx = 0;
static bool g_anime_sources_loaded = false;
static int g_anime_page = 1;
static bool g_anime_has_more = false;
static std::string g_anime_kw;
static std::atomic<uint64_t> g_anime_req_gen{0};

static std::unordered_map<std::string, std::vector<SourceCategory>> g_ext_cat_cache;
static std::vector<SourceCategory> g_cur_cats;
static int g_cur_cat_idx = 0;

// Short Drama sources + pagination
static std::vector<VideoSource> g_drama_sources;
static int g_drama_src_idx = 0;
static bool g_drama_sources_loaded = false;
static int g_drama_page = 1;
static bool g_drama_has_more = false;
static std::string g_drama_kw;
static std::atomic<uint64_t> g_drama_req_gen{0};

static std::atomic<uint64_t> g_ep_req_gen{0};

// Modal pickers
static bool g_src_picker_open = false;
static int g_src_picker_focus = 0;
static int g_src_picker_scroll = 0;

static bool g_cat_picker_open = false;
static int g_cat_picker_focus = 0;
static int g_cat_picker_scroll = 0;

static bool g_line_picker_open = false;
static int g_line_picker_focus = 0;
static int g_line_picker_scroll = 0;

// ---- SceAvPlayer Local Segmented Mini-MP4 State ----
static constexpr const char* kVidCacheDir = "ux0:data/NovaVita/vid_cache";
static bool g_av_mod_loaded = false;
static bool g_video_active = false;
static std::atomic<bool> g_video_paused{false};
static std::atomic<uint64_t> g_video_gen{0};
static bool g_video_hud = true;
static std::string g_video_title;
static std::string g_video_raw_url;
static std::string g_video_stage_msg;
static std::mutex g_vid_meta_mtx;
static std::atomic<int> g_vid_seek_base{0};
static std::atomic<int> g_vid_seg_dur{6};
static std::atomic<int> g_vid_cur_seg{0};
static std::atomic<int> g_vid_ready_local{0};
static std::atomic<bool> g_vid_server_done{false};
static std::atomic<bool> g_vid_session_expired{false};
static std::shared_ptr<std::atomic<bool>> g_vid_cancel_tok;
static std::atomic<uint64_t> g_av_audio_seg_epoch{0};
static std::atomic<int32_t> g_vid_last_event{0};
static std::string g_vid_client_id;
static SceUID g_vid_net_th = -1;
static bool g_av_seg_seen_active = false;
static uint64_t g_av_seg_open_us = 0;
static uint64_t g_av_seg_cur_ms = 0;
static bool g_video_portrait = false;
static int g_cur_ep_idx = -1;
static std::vector<int> g_vid_seg_ramp = {6, 8, 10, 14, 18, 22};
static int g_vid_seg_steady = 24;
static std::mutex g_vid_ramp_mtx;

static std::mutex g_av_handle_mtx;
static SceAvPlayerHandle g_av_player = 0;

static bool av_handle_valid(SceAvPlayerHandle h) {
    uint32_t u = static_cast<uint32_t>(h);
    return u != 0 && u != 0xFFFFFFFFu && (u & 0xFFFF0000u) != 0x806A0000u;
}

static int seg_start_offset_sec(int idx) {
    std::lock_guard<std::mutex> lk(g_vid_ramp_mtx);
    int total = 0;
    for (int i = 0; i < idx; ++i) {
        if (i < static_cast<int>(g_vid_seg_ramp.size())) total += std::max(1, g_vid_seg_ramp[i]);
        else total += std::max(1, g_vid_seg_steady);
    }
    return total;
}
static int g_av_audio_port = -1;
static int g_av_audio_sr = 0;
static int g_av_audio_ch = 0;
static std::mutex g_av_mtx;
static std::unordered_map<void*, SceUID> g_av_tex_blocks;
static vita2d_texture* g_av_tex[2] = {nullptr, nullptr};
static int g_av_tex_idx = 0;
static uint32_t g_av_w = 0, g_av_h = 0;
static std::atomic<bool> g_av_audio_stop{true};
static SceUID g_av_audio_th = -1;

// ---- Music Player State (SceAudio + dr_mp3 / dr_flac) ----
static std::vector<TrackItem> g_tracks;
static int g_music_src = 0;  // 0=NAS本地, 1=网易云日推, 2=网易云搜索
static bool g_music_loaded = false;
static std::mutex g_music_mtx;
static std::atomic<bool> g_music_playing{false};
static std::atomic<bool> g_music_paused{false};
static std::atomic<bool> g_music_buffering{false};
static std::atomic<bool> g_music_stop_req{false};
static std::atomic<uint64_t> g_music_gen{0};
static std::atomic<bool> g_music_pocket_lock{false};
static std::atomic<float> g_music_pos_sec{0.0f};
static std::atomic<float> g_music_dur_sec{0.0f};
static uint64_t g_tracks_gen = 0;
static int g_cur_track_idx = -1;
static std::string g_now_title;
static std::string g_now_artist;
static std::string g_now_cover;
static std::vector<LyricLine> g_lyrics;
static SceUID g_music_th = -1;

static std::string json_str(cJSON* o, const char* k, const char* d = "") {
    cJSON* it = cJSON_GetObjectItem(o, k);
    if (cJSON_IsString(it) && it->valuestring) return it->valuestring;
    if (cJSON_IsNumber(it)) {
        char buf[32];
        std::snprintf(buf, sizeof(buf), "%.0f", it->valuedouble);
        return buf;
    }
    return d;
}

static std::string psv_img_wrap(const std::string& raw, int w, int h) {
    if (raw.empty()) return "";
    return "/api/psv/img?url=" + url_encode(raw) + "&max_w=" + std::to_string(w) + "&max_h=" + std::to_string(h) + "&q=80";
}

// ---- SceAvPlayer Memory Callbacks ----
static void* av_alloc(void*, uint32_t alignment, uint32_t size) {
    if (alignment < 4) alignment = 4;
    return memalign(alignment, size ? size : 16);
}
static void av_free(void*, void* ptr) {
    std::free(ptr);
}
static void* av_alloc_tex(void*, uint32_t alignment, uint32_t size) {
    if (size == 0) return nullptr;
    uint32_t align = std::max<uint32_t>(alignment, 0x40000u);
    uint32_t aligned = (size + align - 1u) & ~(align - 1u);
    SceKernelAllocMemBlockOpt opt{};
    std::memset(&opt, 0, sizeof(opt));
    opt.size = sizeof(SceKernelAllocMemBlockOpt);
    opt.attr = SCE_KERNEL_ALLOC_MEMBLOCK_ATTR_HAS_ALIGNMENT;
    opt.alignment = align;
    SceUID blk = sceKernelAllocMemBlock("nv_av_fb", SCE_KERNEL_MEMBLOCK_TYPE_USER_CDRAM_RW, aligned, &opt);
    if (blk < 0) return nullptr;
    void* base = nullptr;
    if (sceKernelGetMemBlockBase(blk, &base) < 0 || !base) {
        sceKernelFreeMemBlock(blk);
        return nullptr;
    }
    if (sceGxmMapMemory(base, aligned,
                        static_cast<SceGxmMemoryAttribFlags>(SCE_GXM_MEMORY_ATTRIB_READ | SCE_GXM_MEMORY_ATTRIB_WRITE)) < 0) {
        sceKernelFreeMemBlock(blk);
        return nullptr;
    }
    std::lock_guard<std::mutex> lk(g_av_mtx);
    g_av_tex_blocks[base] = blk;
    return base;
}
static void av_free_tex(void*, void* ptr) {
    if (!ptr) return;
    SceUID blk = -1;
    {
        std::lock_guard<std::mutex> lk(g_av_mtx);
        auto it = g_av_tex_blocks.find(ptr);
        if (it != g_av_tex_blocks.end()) {
            blk = it->second;
            g_av_tex_blocks.erase(it);
        }
    }
    if (blk >= 0) {
        sceGxmUnmapMemory(ptr);
        sceKernelFreeMemBlock(blk);
    }
}

static void av_event_cb(void*, int32_t event_id, int32_t, void*) {
    g_vid_last_event.store(event_id);
}

static void set_vid_stage_msg(const std::string& msg) {
    std::lock_guard<std::mutex> lk(g_vid_meta_mtx);
    g_video_stage_msg = msg;
}

static std::string get_vid_stage_msg() {
    std::lock_guard<std::mutex> lk(g_vid_meta_mtx);
    return g_video_stage_msg;
}

static std::string seg_gen_dir(uint64_t gen) {
    return std::string(kVidCacheDir) + "/g" + std::to_string(static_cast<unsigned long long>(gen));
}

static std::string seg_file_path(uint64_t gen, int idx) {
    char buf[40];
    std::snprintf(buf, sizeof(buf), "/seg_%04d.mp4", idx);
    return seg_gen_dir(gen) + buf;
}

static void remove_dir_files(const std::string& dir) {
    SceUID dfd = sceIoDopen(dir.c_str());
    if (dfd < 0) return;
    SceIoDirent ent{};
    std::vector<std::string> files;
    std::vector<std::string> subdirs;
    while (sceIoDread(dfd, &ent) > 0) {
        std::string nm = ent.d_name;
        if (nm == "." || nm == "..") continue;
        std::string full = dir + "/" + nm;
        if (SCE_S_ISDIR(ent.d_stat.st_mode)) subdirs.push_back(std::move(full));
        else files.push_back(std::move(full));
    }
    sceIoDclose(dfd);
    for (const auto& f : files) sceIoRemove(f.c_str());
    for (const auto& sd : subdirs) {
        remove_dir_files(sd);
        sceIoRmdir(sd.c_str());
    }
}

static void clean_vid_cache() {
    ensure_dir_recursive(kVidCacheDir);
    remove_dir_files(kVidCacheDir);
}

static std::string fmt_mmss(float sec) {
    if (sec < 0.0f || !std::isfinite(sec)) sec = 0.0f;
    int s = static_cast<int>(sec);
    char buf[24];
    std::snprintf(buf, sizeof(buf), "%02d:%02d", s / 60, s % 60);
    return buf;
}

// Safe PCM ring-buffered audio output (copies pData under g_av_handle_mtx, never holds lock or spins)
static int av_audio_thread(SceSize, void*) {
    constexpr int kOutFrames = 1024;
    std::vector<uint8_t> ring;
    ring.reserve(16384);
    uint64_t seen_epoch = g_av_audio_seg_epoch.load();
    while (!g_av_audio_stop.load()) {
        uint64_t cur_epoch = g_av_audio_seg_epoch.load();
        if (cur_epoch != seen_epoch) {
            ring.clear();
            seen_epoch = cur_epoch;
        }
        bool got_audio = false;
        int sr = 44100;
        int ch = 2;
        if (!g_video_paused.load()) {
            std::lock_guard<std::mutex> hlk(g_av_handle_mtx);
            if (av_handle_valid(g_av_player) && sceAvPlayerIsActive(g_av_player)) {
                SceAvPlayerFrameInfo ainfo{};
                if (sceAvPlayerGetAudioData(g_av_player, &ainfo) && ainfo.pData) {
                    sr = static_cast<int>(ainfo.details.audio.sampleRate ? ainfo.details.audio.sampleRate : 44100);
                    ch = static_cast<int>(ainfo.details.audio.channelCount ? ainfo.details.audio.channelCount : 2);
                    if (ch < 1 || ch > 2) ch = 2;
                    size_t copy_bytes = ainfo.details.audio.size > 0
                        ? static_cast<size_t>(ainfo.details.audio.size)
                        : static_cast<size_t>(kOutFrames) * ch * sizeof(int16_t);
                    if (ring.size() < 65536) {
                        ring.insert(ring.end(), ainfo.pData, ainfo.pData + copy_bytes);
                    }
                    got_audio = true;
                }
            }
        }
        size_t chunk_bytes = static_cast<size_t>(kOutFrames) * ch * sizeof(int16_t);
        bool drained_any = false;
        if (got_audio) {
            if (g_av_audio_port < 0 || sr != g_av_audio_sr || ch != g_av_audio_ch) {
                if (g_av_audio_port >= 0) {
                    sceAudioOutReleasePort(g_av_audio_port);
                    g_av_audio_port = -1;
                }
                g_av_audio_port = sceAudioOutOpenPort(
                    SCE_AUDIO_OUT_PORT_TYPE_BGM, kOutFrames, sr,
                    ch == 1 ? SCE_AUDIO_OUT_MODE_MONO : SCE_AUDIO_OUT_MODE_STEREO);
                g_av_audio_sr = sr;
                g_av_audio_ch = ch;
                if (ring.size() > chunk_bytes * 4) {
                    ring.erase(ring.begin(), ring.end() - static_cast<std::ptrdiff_t>(chunk_bytes * 2));
                }
            }
            if (g_av_audio_port >= 0) {
                while (ring.size() >= chunk_bytes && !g_av_audio_stop.load() && !g_video_paused.load()) {
                    sceAudioOutOutput(g_av_audio_port, ring.data());
                    ring.erase(ring.begin(), ring.begin() + static_cast<std::ptrdiff_t>(chunk_bytes));
                    drained_any = true;
                }
            }
        }
        if (drained_any) continue;
        sceKernelDelayThread(got_audio ? (2 * 1000) : (6 * 1000));
    }
    return 0;
}

static void remove_file_async(const std::string& path) {
    if (path.empty()) return;
    async_run([path]() { sceIoRemove(path.c_str()); });
}

static SceAvPlayerHandle create_av_player_for_file(const std::string& spath, bool auto_start, std::string* out_err) {
    if (!g_av_mod_loaded) {
        sceSysmoduleLoadModule(SCE_SYSMODULE_AVPLAYER);
        g_av_mod_loaded = true;
    }
    if (!file_exists(spath)) {
        if (out_err) *out_err = "本地视频分片缺失，请重试";
        return 0;
    }
    SceAvPlayerInitData init{};
    std::memset(&init, 0, sizeof(init));
    init.memoryReplacement.allocate = av_alloc;
    init.memoryReplacement.deallocate = av_free;
    init.memoryReplacement.allocateTexture = av_alloc_tex;
    init.memoryReplacement.deallocateTexture = av_free_tex;
    init.eventReplacement.eventCallback = av_event_cb;
    init.basePriority = 0xA0;
    init.numOutputVideoFrameBuffers = 2;
    init.autoStart = auto_start ? SCE_TRUE : SCE_FALSE;

    SceAvPlayerHandle h = sceAvPlayerInit(&init);
    if (!av_handle_valid(h)) {
        if (out_err) {
            char ebuf[64];
            std::snprintf(ebuf, sizeof(ebuf), "SceAvPlayer 初始化失败 0x%08X", static_cast<unsigned>(h));
            *out_err = ebuf;
        }
        return 0;
    }
    int rc = sceAvPlayerAddSource(h, spath.c_str());
    if (rc < 0) {
        if (out_err) {
            char ebuf[64];
            std::snprintf(ebuf, sizeof(ebuf), "加载分片失败 0x%08X", static_cast<unsigned>(rc));
            *out_err = ebuf;
        }
        sceAvPlayerClose(h);
        return 0;
    }
    sceAvPlayerSetTrickSpeed(h, 100);
    return h;
}

static void close_av_player_instance() {
    g_av_audio_seg_epoch.fetch_add(1);
    std::lock_guard<std::mutex> hlk(g_av_handle_mtx);
    if (av_handle_valid(g_av_player)) {
        sceAvPlayerStop(g_av_player);
        sceAvPlayerClose(g_av_player);
        g_av_player = 0;
    }
    g_av_seg_seen_active = false;
    g_av_seg_cur_ms = 0;
}

static bool open_av_segment(uint64_t gen, int seg_idx) {
    close_av_player_instance();
    std::string spath = seg_file_path(gen, seg_idx);
    std::string err;
    std::lock_guard<std::mutex> hlk(g_av_handle_mtx);
    g_vid_last_event.store(0);
    g_av_player = create_av_player_for_file(spath, true, &err);
    if (!av_handle_valid(g_av_player)) {
        if (!err.empty()) ui_toast(err, C_ERR, 3.5f);
        return false;
    }
    g_av_seg_seen_active = false;
    g_av_seg_open_us = sceKernelGetProcessTimeWide();
    g_av_seg_cur_ms = 0;
    return true;
}

// Strictly single-instance SceAvPlayer segment switch (Sony's FileIOLock lives in static BSS!).
// Attempts fast in-place Stop+AddSource reuse first; on failure, synchronously Close before Init.
static bool switch_av_segment_inplace(uint64_t gen, int next_seg) {
    std::string spath = seg_file_path(gen, next_seg);
    if (!file_exists(spath)) {
        ui_toast("本地视频分片缺失，请重试", C_ERR, 3.5f);
        return false;
    }
    std::string err;
    bool ok = false;
    {
        std::lock_guard<std::mutex> hlk(g_av_handle_mtx);
        g_vid_last_event.store(0);
        if (av_handle_valid(g_av_player)) {
            sceAvPlayerStop(g_av_player);
            int rc = sceAvPlayerAddSource(g_av_player, spath.c_str());
            if (rc >= 0) {
                sceAvPlayerSetTrickSpeed(g_av_player, 100);
                g_av_seg_seen_active = false;
                g_av_seg_open_us = sceKernelGetProcessTimeWide();
                g_av_seg_cur_ms = 0;
                ok = true;
            } else {
                sceAvPlayerClose(g_av_player);
                g_av_player = 0;
                g_av_player = create_av_player_for_file(spath, true, &err);
                ok = av_handle_valid(g_av_player);
                g_av_seg_seen_active = false;
                g_av_seg_open_us = sceKernelGetProcessTimeWide();
                g_av_seg_cur_ms = 0;
            }
        } else {
            g_av_player = create_av_player_for_file(spath, true, &err);
            ok = av_handle_valid(g_av_player);
            g_av_seg_seen_active = false;
            g_av_seg_open_us = sceKernelGetProcessTimeWide();
            g_av_seg_cur_ms = 0;
        }
    }
    if (!ok && !err.empty()) ui_toast(err, C_ERR, 3.5f);
    return ok;
}

static void stop_music();

struct VidJobArgs {
    std::string raw_url;
    std::string title;
    int seek_sec = 0;
    bool portrait = false;
    uint64_t my_gen = 0;
    std::string my_dir;
    std::string client_id;
    std::shared_ptr<std::atomic<bool>> cancel;
};

static std::mutex g_vid_job_mtx;
static std::shared_ptr<VidJobArgs> g_vid_pending_job;

static int vid_net_thread_entry(SceSize, void*) {
    std::shared_ptr<VidJobArgs> job;
    {
        std::lock_guard<std::mutex> lk(g_vid_job_mtx);
        job = g_vid_pending_job;
    }
    if (!job || job->cancel->load()) return 0;

    cJSON* req = cJSON_CreateObject();
    cJSON_AddStringToObject(req, "url", job->raw_url.c_str());
    cJSON_AddStringToObject(req, "title", job->title.c_str());
    cJSON_AddNumberToObject(req, "seek", std::max(0, job->seek_sec));
    cJSON_AddBoolToObject(req, "portrait", job->portrait);
    cJSON_AddStringToObject(req, "client_id", job->client_id.c_str());
    cJSON_AddNumberToObject(req, "seq", static_cast<double>(job->my_gen));
    char* body_raw = cJSON_PrintUnformatted(req);
    cJSON_Delete(req);
    std::string body = body_raw ? body_raw : "{}";
    if (body_raw) std::free(body_raw);

    HttpResponse r = http_post_json("/api/psv/vid/start", body, 32, job->cancel.get());
    if (job->cancel->load() || job->my_gen != g_video_gen.load()) return 0;

    std::string sid;
    int srv_ready = 0;
    bool srv_done = false;
    int seg_dur = 6;
    std::string err = "转码失败";
    if (r.ok()) {
        cJSON* root = cJSON_Parse(r.body.c_str());
        if (root) {
            sid = json_str(root, "sid");
            cJSON* rc = cJSON_GetObjectItem(root, "ready_count");
            if (cJSON_IsNumber(rc)) srv_ready = std::max(0, rc->valueint);
            cJSON* sd = cJSON_GetObjectItem(root, "seg_duration");
            if (cJSON_IsNumber(sd) && sd->valueint > 0) seg_dur = sd->valueint;
            cJSON* ramp = cJSON_GetObjectItem(root, "seg_ramp");
            cJSON* steady = cJSON_GetObjectItem(root, "seg_steady");
            if (cJSON_IsArray(ramp) && cJSON_GetArraySize(ramp) > 0) {
                std::lock_guard<std::mutex> rlk(g_vid_ramp_mtx);
                g_vid_seg_ramp.clear();
                int rn = cJSON_GetArraySize(ramp);
                for (int i = 0; i < rn; ++i) {
                    cJSON* ri = cJSON_GetArrayItem(ramp, i);
                    if (cJSON_IsNumber(ri) && ri->valueint > 0) g_vid_seg_ramp.push_back(ri->valueint);
                }
                if (cJSON_IsNumber(steady) && steady->valueint > 0) g_vid_seg_steady = steady->valueint;
            }
            srv_done = cJSON_IsTrue(cJSON_GetObjectItem(root, "done"));
            if (sid.empty()) err = json_str(root, "error", "未返回会话 ID");
            cJSON_Delete(root);
        }
    } else {
        cJSON* root = cJSON_Parse(r.body.c_str());
        if (root) {
            err = json_str(root, "error", "");
            cJSON_Delete(root);
        }
        if (err.empty()) err = r.error.empty() ? ("HTTP " + std::to_string(r.status)) : r.error;
    }
    if (sid.empty() || srv_ready < 1) {
        uint64_t my_gen = job->my_gen;
        async_run_on_main([err, my_gen]() {
            if (my_gen != g_video_gen.load()) return;
            g_video_active = false;
            g_status = err;
            ui_toast(err, C_ERR, 4.0f);
        });
        return 0;
    }

    g_vid_seg_dur.store(seg_dur);
    g_vid_server_done.store(srv_done);

    int dl_idx = 0;
    int dl_fails = 0;
    uint64_t last_poll_us = sceKernelGetProcessTimeWide();
    while (job->my_gen == g_video_gen.load() && !job->cancel->load()) {
        uint64_t now_us = sceKernelGetProcessTimeWide();
        bool need_heartbeat = (!srv_done && (now_us - last_poll_us) >= 30000000ULL);
        bool buffer_full = (dl_idx > g_vid_cur_seg.load() + 2);

        if (dl_idx < srv_ready && !buffer_full) {
            if (dl_idx == 0) set_vid_stage_msg("正在拉取首段 MP4 到本地缓存...");
            char sname[32];
            std::snprintf(sname, sizeof(sname), "seg_%04d.mp4", dl_idx);
            std::string local_p = job->my_dir + "/" + sname;
            std::string dl_err;
            long http_code = 0;
            bool ok = http_download_file(
                "/api/psv/vid/seg/" + sid + "/" + sname,
                local_p, nullptr, &dl_err, 25, job->cancel.get(), &http_code);
            if (job->my_gen != g_video_gen.load() || job->cancel->load()) {
                sceIoRemove(local_p.c_str());
                return 0;
            }
            if (ok && file_size_bytes(local_p) > 1024) {
                dl_idx++;
                dl_fails = 0;
                g_vid_ready_local.store(dl_idx);
                last_poll_us = sceKernelGetProcessTimeWide();
                continue;
            }
            dl_fails++;
            if (dl_idx == 0 || http_code == 404 || dl_fails >= 5) {
                if (dl_idx == 0) {
                    uint64_t my_gen = job->my_gen;
                    async_run_on_main([dl_err, my_gen]() {
                        if (my_gen != g_video_gen.load()) return;
                        g_video_active = false;
                        ui_toast("下载视频分片失败: " + dl_err, C_ERR, 3.5f);
                    });
                } else {
                    if (http_code == 404) g_vid_session_expired.store(true);
                    g_vid_server_done.store(true);
                }
                break;
            }
            if (srv_done) break;
            sceKernelDelayThread(400 * 1000);
            continue;
        }
        if (srv_done && dl_idx >= srv_ready) {
            g_vid_server_done.store(true);
            break;
        }
        // Sleep ~450ms (checking cancel frequently); poll status if starving OR heartbeat due (keeps paused session alive)
        for (int k = 0; k < 9 && job->my_gen == g_video_gen.load() && !job->cancel->load(); ++k) {
            sceKernelDelayThread(50 * 1000);
        }
        if (job->my_gen != g_video_gen.load() || job->cancel->load()) return 0;
        if (buffer_full && !need_heartbeat) continue;

        HttpResponse sr = http_get("/api/psv/vid/status?sid=" + sid, 10, job->cancel.get());
        last_poll_us = sceKernelGetProcessTimeWide();
        if (job->my_gen != g_video_gen.load() || job->cancel->load()) return 0;
        if (!sr.ok()) {
            if (sr.status == 404) {
                g_vid_session_expired.store(true);
                g_vid_server_done.store(true);
                break;
            }
            continue;
        }
        cJSON* root = cJSON_Parse(sr.body.c_str());
        if (root) {
            cJSON* rc = cJSON_GetObjectItem(root, "ready_count");
            if (cJSON_IsNumber(rc)) srv_ready = std::max(srv_ready, rc->valueint);
            srv_done = cJSON_IsTrue(cJSON_GetObjectItem(root, "done"));
            g_vid_server_done.store(srv_done);
            cJSON_Delete(root);
        }
    }
    return 0;
}

static void stop_video_playback(bool notify_server = true) {
    g_video_gen.fetch_add(1);
    if (g_vid_cancel_tok) g_vid_cancel_tok->store(true);
    g_video_active = false;
    g_video_paused.store(false);
    g_av_audio_stop.store(true);
    if (g_vid_net_th >= 0) {
        sceKernelWaitThreadEnd(g_vid_net_th, nullptr, nullptr);
        sceKernelDeleteThread(g_vid_net_th);
        g_vid_net_th = -1;
    }
    if (g_av_audio_th >= 0) {
        sceKernelWaitThreadEnd(g_av_audio_th, nullptr, nullptr);
        sceKernelDeleteThread(g_av_audio_th);
        g_av_audio_th = -1;
    }
    close_av_player_instance();
    if (g_av_audio_port >= 0) {
        sceAudioOutReleasePort(g_av_audio_port);
        g_av_audio_port = -1;
    }
    g_av_audio_sr = 0;
    g_av_audio_ch = 0;
    for (int i = 0; i < 2; ++i) {
        if (g_av_tex[i]) {
            ui_defer_free_texture(g_av_tex[i]);
            g_av_tex[i] = nullptr;
        }
    }
    g_av_w = g_av_h = 0;
    g_vid_cur_seg.store(0);
    g_vid_ready_local.store(0);
    g_vid_server_done.store(false);
    g_vid_session_expired.store(false);
    clean_vid_cache();
    if (notify_server) {
        async_run([]() { http_post_json("/api/psv/vid/stop", "{}", 6); });
    }
}

static void start_video_from_raw_url(const std::string& raw_url, const std::string& title, int seek_sec = 0) {
    stop_music();
    stop_video_playback(false);
    if (g_vid_client_id.empty()) {
        char cid[32];
        std::snprintf(cid, sizeof(cid), "nv_%llx", static_cast<unsigned long long>(sceKernelGetProcessTimeWide()));
        g_vid_client_id = cid;
    }
    uint64_t my_gen = g_video_gen.fetch_add(1) + 1;
    auto cancel_tok = std::make_shared<std::atomic<bool>>(false);
    g_vid_cancel_tok = cancel_tok;
    g_video_active = true;
    g_video_paused.store(false);
    g_video_hud = true;
    g_video_title = title;
    g_video_raw_url = raw_url;
    g_vid_seek_base.store(std::max(0, seek_sec));
    g_vid_cur_seg.store(0);
    g_vid_ready_local.store(0);
    g_vid_server_done.store(false);
    g_vid_session_expired.store(false);
    g_vid_seg_dur.store(6);
    set_vid_stage_msg(seek_sec > 0 ? ("正在跳转至 " + fmt_mmss(static_cast<float>(seek_sec)) + "...")
                                   : "正在手机 NAS 转码首段 MP4...");
    g_status = "正在启动手机 NAS 视频转码...";
    std::string my_dir = seg_gen_dir(my_gen);
    ensure_dir_recursive(my_dir);

    auto job = std::make_shared<VidJobArgs>();
    job->raw_url = raw_url;
    job->title = title;
    job->seek_sec = seek_sec;
    job->portrait = g_video_portrait;
    job->my_gen = my_gen;
    job->my_dir = my_dir;
    job->client_id = g_vid_client_id;
    job->cancel = cancel_tok;
    {
        std::lock_guard<std::mutex> lk(g_vid_job_mtx);
        g_vid_pending_job = job;
    }
    g_vid_net_th = sceKernelCreateThread("nv_vid_net", vid_net_thread_entry, 0x10000100, 0x20000, 0, 0, nullptr);
    if (g_vid_net_th >= 0) {
        sceKernelStartThread(g_vid_net_th, 0, nullptr);
    } else {
        g_video_active = false;
        ui_toast("创建视频缓冲线程失败", C_ERR, 3.0f);
    }
}

// ---- Music Playback Thread (cancelable download + exact frame timing + synced lyrics) ----
static void play_track_index(int idx);

static void music_worker(TrackItem tr, int idx, uint64_t my_gen) {
    g_music_buffering.store(true);
    g_music_pos_sec.store(0.0f);
    g_music_dur_sec.store(0.0f);
    std::string url = tr.is_ncm
        ? ("/api/psv/audio?type=ncm&id=" + url_encode(tr.id))
        : ("/api/psv/audio?type=local&path=" + url_encode(tr.path));
    HttpResponse r = http_get(url, 60, &g_music_stop_req);
    if (g_music_stop_req.load() || my_gen != g_music_gen.load()) {
        g_music_buffering.store(false);
        g_music_playing.store(false);
        return;
    }
    if (!r.ok() || r.body.size() < 1024) {
        std::string msg = r.error.empty() ? ("音频加载失败 HTTP " + std::to_string(r.status)) : ("音频加载失败: " + r.error);
        async_run_on_main([msg]() { ui_toast(msg, C_ERR); });
        g_music_buffering.store(false);
        g_music_playing.store(false);
        return;
    }

    async_run([tr, my_gen]() {
        std::string lurl = tr.is_ncm ? ("/api/ncm/lyric?id=" + url_encode(tr.id))
                                     : ("/api/music/lrc?path=" + url_encode(tr.path));
        HttpResponse lr = http_get(lurl, 10);
        if (!lr.ok() || my_gen != g_music_gen.load()) return;
        std::vector<LyricLine> lns;
        cJSON* root = cJSON_Parse(lr.body.c_str());
        if (root) {
            cJSON* arr = cJSON_GetObjectItem(root, "lines");
            if (cJSON_IsArray(arr)) {
                int n = cJSON_GetArraySize(arr);
                for (int i = 0; i < std::min(n, 200); ++i) {
                    cJSON* it = cJSON_GetArrayItem(arr, i);
                    std::string t = json_str(it, "text");
                    if (t.empty()) continue;
                    LyricLine ll;
                    cJSON* jt = cJSON_GetObjectItem(it, "time");
                    ll.time = cJSON_IsNumber(jt) ? static_cast<float>(jt->valuedouble) : static_cast<float>(i * 3);
                    ll.text = std::move(t);
                    lns.push_back(std::move(ll));
                }
            }
            cJSON_Delete(root);
        }
        std::sort(lns.begin(), lns.end(), [](const LyricLine& a, const LyricLine& b) {
            return a.time < b.time;
        });
        std::lock_guard<std::mutex> lk(g_music_mtx);
        if (my_gen != g_music_gen.load()) return;
        g_lyrics = std::move(lns);
    });

    const bool is_flac = (r.body.size() >= 4 && std::memcmp(r.body.data(), "fLaC", 4) == 0);
    constexpr int kChunkFrames = 1024;
    int port = -1;
    bool finished_naturally = false;
    bool bad_format = false;
    uint64_t played_frames = 0;

    if (is_flac) {
        drflac* flac = drflac_open_memory(r.body.data(), r.body.size(), nullptr);
        if (flac) {
            int ch = static_cast<int>(flac->channels);
            if (ch < 1 || ch > 8 || flac->sampleRate == 0) {
                bad_format = true;
            } else {
                float sr_f = static_cast<float>(flac->sampleRate);
                if (flac->totalPCMFrameCount > 0) {
                    g_music_dur_sec.store(static_cast<float>(flac->totalPCMFrameCount) / sr_f);
                }
                int out_ch = (ch == 1) ? 1 : 2;
                std::vector<int16_t> dec_buf(static_cast<size_t>(kChunkFrames) * ch);
                std::vector<int16_t> out_buf(static_cast<size_t>(kChunkFrames) * out_ch);
                port = sceAudioOutOpenPort(SCE_AUDIO_OUT_PORT_TYPE_BGM, kChunkFrames,
                                           flac->sampleRate,
                                           out_ch == 1 ? SCE_AUDIO_OUT_MODE_MONO : SCE_AUDIO_OUT_MODE_STEREO);
                if (port < 0) {
                    bad_format = true;
                } else {
                    g_music_buffering.store(false);
                    while (!g_music_stop_req.load() && my_gen == g_music_gen.load()) {
                        sceKernelPowerTick(SCE_KERNEL_POWER_TICK_DISABLE_AUTO_SUSPEND);
                        if (g_music_paused.load()) {
                            sceKernelDelayThread(20 * 1000);
                            continue;
                        }
                        drflac_uint64 got = drflac_read_pcm_frames_s16(flac, kChunkFrames, dec_buf.data());
                        if (got == 0) { finished_naturally = true; break; }
                        played_frames += got;
                        g_music_pos_sec.store(static_cast<float>(played_frames) / sr_f);
                        if (ch > 2) {
                            std::memset(out_buf.data(), 0, out_buf.size() * sizeof(int16_t));
                            for (drflac_uint64 i = 0; i < got; ++i) {
                                out_buf[i * 2] = dec_buf[i * ch];
                                out_buf[i * 2 + 1] = dec_buf[i * ch + 1];
                            }
                            sceAudioOutOutput(port, out_buf.data());
                        } else {
                            if (got < kChunkFrames) {
                                std::memset(dec_buf.data() + got * ch, 0,
                                            static_cast<size_t>(kChunkFrames - got) * ch * sizeof(int16_t));
                            }
                            sceAudioOutOutput(port, dec_buf.data());
                        }
                    }
                }
            }
            drflac_close(flac);
        }
    } else {
        drmp3 mp3{};
        if (drmp3_init_memory(&mp3, r.body.data(), r.body.size(), nullptr)) {
            int ch = static_cast<int>(mp3.channels);
            if (ch < 1 || ch > 8 || mp3.sampleRate == 0) {
                bad_format = true;
            } else {
                float sr_f = static_cast<float>(mp3.sampleRate);
                drmp3_uint64 total_frames = drmp3_get_pcm_frame_count(&mp3);
                if (total_frames > 0) {
                    g_music_dur_sec.store(static_cast<float>(total_frames) / sr_f);
                }
                int out_ch = (ch == 1) ? 1 : 2;
                std::vector<int16_t> dec_buf(static_cast<size_t>(kChunkFrames) * ch);
                std::vector<int16_t> out_buf(static_cast<size_t>(kChunkFrames) * out_ch);
                port = sceAudioOutOpenPort(SCE_AUDIO_OUT_PORT_TYPE_BGM, kChunkFrames,
                                           mp3.sampleRate,
                                           out_ch == 1 ? SCE_AUDIO_OUT_MODE_MONO : SCE_AUDIO_OUT_MODE_STEREO);
                if (port < 0) {
                    bad_format = true;
                } else {
                    g_music_buffering.store(false);
                    while (!g_music_stop_req.load() && my_gen == g_music_gen.load()) {
                        sceKernelPowerTick(SCE_KERNEL_POWER_TICK_DISABLE_AUTO_SUSPEND);
                        if (g_music_paused.load()) {
                            sceKernelDelayThread(20 * 1000);
                            continue;
                        }
                        drmp3_uint64 got = drmp3_read_pcm_frames_s16(&mp3, kChunkFrames, dec_buf.data());
                        if (got == 0) { finished_naturally = true; break; }
                        played_frames += got;
                        g_music_pos_sec.store(static_cast<float>(played_frames) / sr_f);
                        if (ch > 2) {
                            std::memset(out_buf.data(), 0, out_buf.size() * sizeof(int16_t));
                            for (drmp3_uint64 i = 0; i < got; ++i) {
                                out_buf[i * 2] = dec_buf[i * ch];
                                out_buf[i * 2 + 1] = dec_buf[i * ch + 1];
                            }
                            sceAudioOutOutput(port, out_buf.data());
                        } else {
                            if (got < kChunkFrames) {
                                std::memset(dec_buf.data() + got * ch, 0,
                                            static_cast<size_t>(kChunkFrames - got) * ch * sizeof(int16_t));
                            }
                            sceAudioOutOutput(port, dec_buf.data());
                        }
                    }
                }
            }
            drmp3_uninit(&mp3);
        }
    }
    if (port >= 0) sceAudioOutReleasePort(port);
    g_music_buffering.store(false);
    if (bad_format && my_gen == g_music_gen.load()) {
        async_run_on_main([]() { ui_toast("不支持该音频采样率/声道", C_ERR); });
    }
    g_music_playing.store(false);
    uint64_t tr_gen = g_tracks_gen;
    if (finished_naturally && !g_music_stop_req.load() && my_gen == g_music_gen.load()) {
        async_run_on_main([idx, my_gen, tr_gen]() {
            if (my_gen == g_music_gen.load() && tr_gen == g_tracks_gen && !g_tracks.empty()) {
                play_track_index((idx + 1) % static_cast<int>(g_tracks.size()));
            }
        });
    }
}

static void stop_music() {
    g_music_gen.fetch_add(1);
    g_music_stop_req.store(true);
    if (g_music_th >= 0) {
        sceKernelWaitThreadEnd(g_music_th, nullptr, nullptr);
        sceKernelDeleteThread(g_music_th);
        g_music_th = -1;
    }
    g_music_buffering.store(false);
    g_music_playing.store(false);
    g_music_paused.store(false);
    g_music_pos_sec.store(0.0f);
    g_music_dur_sec.store(0.0f);
}

static TrackItem g_pending_tr;
static int g_pending_idx = 0;
static uint64_t g_pending_gen = 0;

static int music_thread_entry(SceSize, void*) {
    music_worker(g_pending_tr, g_pending_idx, g_pending_gen);
    return 0;
}

static void play_track_index(int idx) {
    if (idx < 0 || idx >= static_cast<int>(g_tracks.size())) return;
    stop_music();
    g_cur_track_idx = idx;
    g_pending_tr = g_tracks[idx];
    g_pending_idx = idx;
    g_pending_gen = g_music_gen.fetch_add(1) + 1;
    {
        std::lock_guard<std::mutex> lk(g_music_mtx);
        g_now_title = g_pending_tr.title;
        g_now_artist = g_pending_tr.artist;
        g_now_cover = g_pending_tr.cover;
        g_lyrics.clear();
    }
    g_music_stop_req.store(false);
    g_music_paused.store(false);
    g_music_playing.store(true);
    g_music_th = sceKernelCreateThread("nv_music", music_thread_entry, 0x10000100, 0x40000, 0, 0, nullptr);
    if (g_music_th >= 0) {
        sceKernelStartThread(g_music_th, 0, nullptr);
    } else {
        g_music_buffering.store(false);
        g_music_playing.store(false);
        ui_toast("创建音乐播放线程失败", C_ERR);
    }
}

// ---- Data Loaders (All Anime / Ext Module / Short Drama Sources) ----
static std::string ext_cover_wrap(const std::string& src_key, const std::string& raw_cov) {
    if (raw_cov.empty()) return "";
    if (raw_cov.rfind("http://", 0) == 0 || raw_cov.rfind("https://", 0) == 0) {
        return "/api/sources/img?source=" + url_encode(src_key) + "&url=" + url_encode(raw_cov);
    }
    return raw_cov;
}

static void parse_maccms_items(cJSON* arr, const std::string& fallback_src, const std::string& fallback_name,
                               const std::string& api_kind, std::vector<MediaItem>& items) {
    if (!cJSON_IsArray(arr)) return;
    int n = cJSON_GetArraySize(arr);
    for (int i = 0; i < n; ++i) {
        cJSON* it = cJSON_GetArrayItem(arr, i);
        MediaItem m;
        m.id = json_str(it, "vod_id");
        if (m.id.empty()) m.id = json_str(it, "id");
        m.source = json_str(it, "source_key");
        if (m.source.empty()) m.source = json_str(it, "source", fallback_src.c_str());
        m.source_name = json_str(it, "source_name");
        if (m.source_name.empty()) m.source_name = fallback_name.empty() ? m.source : fallback_name;
        m.api_kind = (m.source.rfind("kz_", 0) == 0) ? "kazumi" : api_kind;
        m.title = json_str(it, "name");
        if (m.title.empty()) m.title = json_str(it, "title", "未命名");
        m.cover = json_str(it, "pic");
        if (m.cover.empty()) m.cover = json_str(it, "cover");
        m.subtitle = json_str(it, "remarks");
        if (m.subtitle.empty()) m.subtitle = json_str(it, "episode");
        m.kind = "anime";
        if (!m.id.empty()) items.push_back(std::move(m));
    }
}

static void parse_ext_items(cJSON* arr, const std::string& src_key, const std::string& src_name,
                            std::vector<MediaItem>& items) {
    if (!cJSON_IsArray(arr)) return;
    int n = cJSON_GetArraySize(arr);
    for (int i = 0; i < n; ++i) {
        cJSON* it = cJSON_GetArrayItem(arr, i);
        MediaItem m;
        m.raw_source_id = json_str(it, "sourceId");
        m.id = json_str(it, "id");
        if (m.raw_source_id.empty()) m.raw_source_id = m.id;
        if (m.id.empty()) m.id = m.raw_source_id;
        m.source = json_str(it, "source", src_key.c_str());
        m.source_name = json_str(it, "source_name", src_name.c_str());
        m.api_kind = "ext_module";
        m.kind = "anime";
        m.title = json_str(it, "title", "未命名");
        std::string raw_cov = json_str(it, "cover");
        m.cover = ext_cover_wrap(m.source, raw_cov);
        m.subtitle = json_str(it, "remark");
        if (m.subtitle.empty()) m.subtitle = json_str(it, "desc");
        if (!m.raw_source_id.empty()) items.push_back(std::move(m));
    }
}

static void parse_drama_items(cJSON* arr, const std::string& fallback_src, const std::string& fallback_name,
                              std::vector<MediaItem>& items) {
    if (!cJSON_IsArray(arr)) return;
    int n = cJSON_GetArraySize(arr);
    for (int i = 0; i < n; ++i) {
        cJSON* it = cJSON_GetArrayItem(arr, i);
        MediaItem m;
        m.id = json_str(it, "id");
        if (m.id.empty()) m.id = json_str(it, "series_id");
        m.source = json_str(it, "source", fallback_src.c_str());
        m.source_name = json_str(it, "source_label", fallback_name.c_str());
        m.api_kind = "drama";
        m.title = json_str(it, "title", "短剧");
        m.cover = json_str(it, "cover");
        m.subtitle = json_str(it, "episode_label");
        if (m.subtitle.empty()) m.subtitle = json_str(it, "total_episodes");
        m.kind = "drama";
        if (!m.id.empty()) items.push_back(std::move(m));
    }
}

static void load_anime_sources_and_initial() {
    g_anime_sources_loaded = true;
    g_anime_loaded = true;
    uint64_t req_gen = ++g_anime_req_gen;
    g_status = "加载全部影视源...";
    async_run([req_gen]() {
        HttpResponse rh = http_get("/api/anime/home", 20);
        HttpResponse rl = http_get("/api/sources/list?extended=1", 16);

        std::vector<VideoSource> maccms_srcs;
        std::vector<VideoSource> kazumi_srcs;
        std::vector<VideoSource> ext_std_srcs;
        std::vector<VideoSource> ext_more_srcs;
        std::vector<MediaItem> init_items;
        int init_page = 1;
        bool init_more = false;

        if (rh.ok()) {
            cJSON* root = cJSON_Parse(rh.body.c_str());
            if (root) {
                cJSON* sarr = cJSON_GetObjectItem(root, "sources");
                if (cJSON_IsArray(sarr)) {
                    int n = cJSON_GetArraySize(sarr);
                    for (int i = 0; i < n; ++i) {
                        cJSON* it = cJSON_GetArrayItem(sarr, i);
                        cJSON* en = cJSON_GetObjectItem(it, "enabled");
                        if (en && cJSON_IsFalse(en)) continue;
                        VideoSource vs;
                        vs.key = json_str(it, "key");
                        vs.name = json_str(it, "name", vs.key.c_str());
                        std::string k = json_str(it, "kind", "maccms");
                        if (vs.key.empty()) continue;
                        if (k == "kazumi") {
                            vs.api_kind = "kazumi";
                            vs.badge = "Kazumi·搜";
                            kazumi_srcs.push_back(std::move(vs));
                        } else {
                            vs.api_kind = "maccms";
                            vs.badge = "资源站";
                            if (vs.key == "modu") maccms_srcs.insert(maccms_srcs.begin(), std::move(vs));
                            else maccms_srcs.push_back(std::move(vs));
                        }
                    }
                }
                cJSON* latest = cJSON_GetObjectItem(root, "latest");
                if (latest) {
                    cJSON* pg = cJSON_GetObjectItem(latest, "page");
                    cJSON* pc = cJSON_GetObjectItem(latest, "pagecount");
                    if (cJSON_IsNumber(pg)) init_page = std::max(1, pg->valueint);
                    if (cJSON_IsNumber(pc)) init_more = init_page < pc->valueint;
                    parse_maccms_items(cJSON_GetObjectItem(latest, "items"), "modu", "魔都动漫", "maccms", init_items);
                }
                cJSON_Delete(root);
            }
        }

        if (rl.ok()) {
            cJSON* root = cJSON_Parse(rl.body.c_str());
            if (root) {
                cJSON* sarr = cJSON_GetObjectItem(root, "sources");
                if (cJSON_IsArray(sarr)) {
                    int n = cJSON_GetArraySize(sarr);
                    for (int i = 0; i < n; ++i) {
                        cJSON* it = cJSON_GetArrayItem(sarr, i);
                        VideoSource vs;
                        vs.key = json_str(it, "id");
                        vs.name = json_str(it, "name", vs.key.c_str());
                        std::string grp = json_str(it, "group", "standard");
                        vs.adult = cJSON_IsTrue(cJSON_GetObjectItem(it, "adult"));
                        vs.api_kind = "ext_module";
                        if (vs.key.empty()) continue;
                        if (grp == "extended" || vs.adult) {
                            vs.badge = "扩展";
                            ext_more_srcs.push_back(std::move(vs));
                        } else {
                            vs.badge = "影视源";
                            ext_std_srcs.push_back(std::move(vs));
                        }
                    }
                }
                cJSON_Delete(root);
            }
        }

        std::vector<VideoSource> merged;
        for (auto& s : maccms_srcs) merged.push_back(std::move(s));
        for (auto& s : ext_std_srcs) merged.push_back(std::move(s));
        for (auto& s : kazumi_srcs) merged.push_back(std::move(s));
        for (auto& s : ext_more_srcs) merged.push_back(std::move(s));

        if (merged.empty()) {
            merged.push_back({"modu", "魔都动漫", "maccms", "资源站", false});
        }

        async_run_on_main([req_gen, merged = std::move(merged), init_items = std::move(init_items), init_page, init_more]() mutable {
            g_anime_sources = std::move(merged);
            g_anime_src_idx = 0;
            g_cur_cats.clear();
            g_cur_cat_idx = 0;
            if (req_gen != g_anime_req_gen.load()) return;
            g_anime_list = std::move(init_items);
            g_anime_page = init_page;
            g_anime_has_more = init_more;
            g_anime_kw.clear();
            if (g_subtab == 0 && !g_in_episodes) {
                g_focus = std::clamp(g_focus, 0, std::max(0, static_cast<int>(g_anime_list.size()) - 1));
                g_scroll = std::min(g_scroll, g_focus);
            }
            g_status = "共 " + std::to_string(g_anime_sources.size()) + " 个源 · " + std::to_string(g_anime_list.size()) + " 部";
        });
    });
}

static void fetch_anime(const std::string& kw = "", int page = 1) {
    if (g_anime_sources.empty()) {
        load_anime_sources_and_initial();
        return;
    }
    g_anime_src_idx = std::clamp(g_anime_src_idx, 0, static_cast<int>(g_anime_sources.size()) - 1);
    VideoSource src = g_anime_sources[g_anime_src_idx];
    g_anime_loaded = true;
    g_anime_kw = kw;
    g_anime_page = std::max(1, page);
    uint64_t req_gen = ++g_anime_req_gen;

    // Kazumi rules do NOT support browse/latest (backend falls back to modu)
    if (src.api_kind == "kazumi" && kw.empty()) {
        g_anime_list.clear();
        g_anime_has_more = false;
        g_focus = 0; g_scroll = 0;
        g_status = src.name + " 仅支持搜索 · 按 △ 输入片名";
        return;
    }

    int wanted_cat_idx = g_cur_cat_idx;
    std::string known_cat_id;
    bool have_cached_cats = false;
    if (src.api_kind == "ext_module") {
        auto it = g_ext_cat_cache.find(src.key);
        if (it != g_ext_cat_cache.end()) {
            have_cached_cats = true;
            g_cur_cats = it->second;
            if (!g_cur_cats.empty()) {
                g_cur_cat_idx = std::clamp(wanted_cat_idx, 0, static_cast<int>(g_cur_cats.size()) - 1);
                known_cat_id = g_cur_cats[g_cur_cat_idx].id;
            } else {
                g_cur_cat_idx = 0;
            }
        } else {
            g_cur_cats.clear();
            g_cur_cat_idx = 0;
        }
    } else {
        g_cur_cats.clear();
        g_cur_cat_idx = 0;
    }

    g_status = kw.empty() ? ("加载 " + src.name + " 第" + std::to_string(g_anime_page) + "页...")
                          : ("搜索[" + src.name + "]: " + kw);
    if (g_subtab == 0 && !g_in_episodes) {
        g_focus = 0; g_scroll = 0;
    }

    async_run([src, kw, page = g_anime_page, req_gen, have_cached_cats, known_cat_id, wanted_cat_idx]() {
        std::vector<MediaItem> items;
        std::vector<SourceCategory> fetched_cats;
        bool update_cats = false;
        bool has_more = false;
        int out_page = page;
        std::string err;

        if (src.api_kind == "ext_module") {
            std::string cat_id = known_cat_id;
            if (kw.empty() && !have_cached_cats) {
                HttpResponse rc = http_get("/api/sources/categories?source=" + url_encode(src.key), 18);
                if (rc.ok()) {
                    cJSON* croot = cJSON_Parse(rc.body.c_str());
                    if (croot) {
                        cJSON* carr = cJSON_GetObjectItem(croot, "categories");
                        if (cJSON_IsArray(carr)) {
                            int cn = cJSON_GetArraySize(carr);
                            for (int i = 0; i < cn; ++i) {
                                cJSON* ci = cJSON_GetArrayItem(carr, i);
                                SourceCategory sc;
                                sc.id = json_str(ci, "id");
                                sc.name = json_str(ci, "name", sc.id.c_str());
                                if (!sc.id.empty()) fetched_cats.push_back(std::move(sc));
                            }
                        }
                        cJSON_Delete(croot);
                    }
                    update_cats = true;
                    if (!fetched_cats.empty()) {
                        int ci = std::clamp(wanted_cat_idx, 0, static_cast<int>(fetched_cats.size()) - 1);
                        cat_id = fetched_cats[ci].id;
                    }
                }
            }
            std::string url = kw.empty()
                ? ("/api/sources/catalog?source=" + url_encode(src.key) + "&category=" + url_encode(cat_id) + "&page=" + std::to_string(page))
                : ("/api/sources/search?source=" + url_encode(src.key) + "&q=" + url_encode(kw) + "&page=" + std::to_string(page));
            HttpResponse r = http_get(url, 24);
            if (!r.ok()) {
                err = r.error.empty() ? ("HTTP " + std::to_string(r.status)) : r.error;
            } else {
                cJSON* root = cJSON_Parse(r.body.c_str());
                if (root) {
                    cJSON* arr = cJSON_GetObjectItem(root, "items");
                    if (!cJSON_IsArray(arr)) arr = cJSON_GetObjectItem(root, "results");
                    parse_ext_items(arr, src.key, src.name, items);
                    has_more = cJSON_IsTrue(cJSON_GetObjectItem(root, "has_more"));
                    cJSON* pg = cJSON_GetObjectItem(root, "page");
                    if (cJSON_IsNumber(pg)) out_page = std::max(1, pg->valueint);
                    cJSON_Delete(root);
                }
            }
        } else {
            std::string url = kw.empty()
                ? ("/api/anime/latest?source=" + url_encode(src.key) + "&page=" + std::to_string(page))
                : ("/api/anime/search?source=" + url_encode(src.key) + "&q=" + url_encode(kw));
            HttpResponse r = http_get(url, 22);
            if (!r.ok()) {
                err = r.error.empty() ? ("HTTP " + std::to_string(r.status)) : r.error;
            } else {
                cJSON* root = cJSON_Parse(r.body.c_str());
                if (root) {
                    if (kw.empty()) {
                        parse_maccms_items(cJSON_GetObjectItem(root, "items"), src.key, src.name, src.api_kind, items);
                        cJSON* pg = cJSON_GetObjectItem(root, "page");
                        cJSON* pc = cJSON_GetObjectItem(root, "pagecount");
                        if (cJSON_IsNumber(pg)) out_page = std::max(1, pg->valueint);
                        if (cJSON_IsNumber(pc)) has_more = out_page < pc->valueint;
                    } else {
                        parse_maccms_items(cJSON_GetObjectItem(root, "items"), src.key, src.name, src.api_kind, items);
                        if (items.empty()) {
                            parse_maccms_items(cJSON_GetObjectItem(root, "results"), src.key, src.name, src.api_kind, items);
                        }
                    }
                    cJSON_Delete(root);
                }
            }
        }

        async_run_on_main([src, req_gen, update_cats, fetched_cats = std::move(fetched_cats),
                           items = std::move(items), out_page, has_more, err]() mutable {
            if (update_cats && !fetched_cats.empty()) {
                g_ext_cat_cache[src.key] = fetched_cats;
            }
            if (req_gen != g_anime_req_gen.load()) return;
            if (update_cats) {
                g_cur_cats = std::move(fetched_cats);
                g_cur_cat_idx = g_cur_cats.empty() ? 0 : std::clamp(g_cur_cat_idx, 0, static_cast<int>(g_cur_cats.size()) - 1);
            }
            g_anime_list = std::move(items);
            g_anime_page = out_page;
            g_anime_has_more = has_more;
            if (g_subtab == 0 && !g_in_episodes) {
                g_focus = std::clamp(g_focus, 0, std::max(0, static_cast<int>(g_anime_list.size()) - 1));
                g_scroll = std::min(g_scroll, g_focus);
            }
            if (!err.empty()) {
                g_status = src.name + " 加载失败: " + err;
            } else if (g_anime_list.empty()) {
                g_status = src.name + " 暂无结果 · 可按 □ 换源";
            } else {
                g_status = src.name + " · 第" + std::to_string(out_page) + "页 · " + std::to_string(g_anime_list.size()) + " 部";
            }
        });
    });
}

static void fetch_drama(const std::string& kw = "", int page = 1);

static void load_drama_sources_and_initial() {
    g_drama_sources_loaded = true;
    g_drama_loaded = true;
    uint64_t req_gen = ++g_drama_req_gen;
    g_status = "加载全部短剧源...";
    async_run([req_gen]() {
        HttpResponse rs = http_get("/api/drama/status", 12);
        std::vector<VideoSource> srcs;
        if (rs.ok()) {
            cJSON* root = cJSON_Parse(rs.body.c_str());
            if (root) {
                cJSON* arr = cJSON_GetObjectItem(root, "sources");
                if (cJSON_IsArray(arr)) {
                    int n = cJSON_GetArraySize(arr);
                    for (int i = 0; i < n; ++i) {
                        cJSON* it = cJSON_GetArrayItem(arr, i);
                        cJSON* av = cJSON_GetObjectItem(it, "available");
                        if (av && cJSON_IsFalse(av)) continue;
                        VideoSource vs;
                        vs.key = json_str(it, "id");
                        vs.name = json_str(it, "label", vs.key.c_str());
                        std::string k = json_str(it, "kind", "native");
                        vs.api_kind = (k == "cms") ? "drama_cms" : "drama_native";
                        vs.badge = (k == "cms") ? "短剧CMS" : "官方";
                        if (!vs.key.empty()) srcs.push_back(std::move(vs));
                    }
                }
                cJSON_Delete(root);
            }
        }
        if (srcs.empty()) {
            srcs.push_back({"hongguo", "红果短剧", "drama_native", "官方", false});
        }
        VideoSource first = srcs[0];
        HttpResponse r = http_get("/api/drama/browse?source=" + url_encode(first.key) + "&page=1", 18);
        std::vector<MediaItem> items;
        bool has_more = false;
        if (r.ok()) {
            cJSON* root = cJSON_Parse(r.body.c_str());
            if (root) {
                cJSON* arr = cJSON_GetObjectItem(root, "items");
                if (!cJSON_IsArray(arr)) arr = cJSON_GetObjectItem(root, "results");
                if (!cJSON_IsArray(arr)) arr = cJSON_GetObjectItem(root, "list");
                parse_drama_items(arr, first.key, first.name, items);
                has_more = cJSON_IsTrue(cJSON_GetObjectItem(root, "has_more"));
                cJSON_Delete(root);
            }
        }
        async_run_on_main([req_gen, srcs = std::move(srcs), items = std::move(items), has_more]() mutable {
            g_drama_sources = std::move(srcs);
            g_drama_src_idx = 0;
            if (req_gen != g_drama_req_gen.load()) return;
            g_drama_list = std::move(items);
            g_drama_page = 1;
            g_drama_has_more = has_more;
            g_drama_kw.clear();
            if (g_subtab == 1 && !g_in_episodes) {
                g_focus = std::clamp(g_focus, 0, std::max(0, static_cast<int>(g_drama_list.size()) - 1));
                g_scroll = std::min(g_scroll, g_focus);
            }
            g_status = "共 " + std::to_string(g_drama_sources.size()) + " 个短剧源 · " + std::to_string(g_drama_list.size()) + " 部";
        });
    });
}

static void fetch_drama(const std::string& kw, int page) {
    if (g_drama_sources.empty()) {
        load_drama_sources_and_initial();
        return;
    }
    g_drama_src_idx = std::clamp(g_drama_src_idx, 0, static_cast<int>(g_drama_sources.size()) - 1);
    VideoSource src = g_drama_sources[g_drama_src_idx];
    g_drama_loaded = true;
    g_drama_kw = kw;
    g_drama_page = std::max(1, page);
    uint64_t req_gen = ++g_drama_req_gen;
    g_status = kw.empty() ? ("加载 " + src.name + " 第" + std::to_string(g_drama_page) + "页...")
                          : ("搜索短剧[" + src.name + "]: " + kw);
    if (g_subtab == 1 && !g_in_episodes) {
        g_focus = 0; g_scroll = 0;
    }
    async_run([src, kw, page = g_drama_page, req_gen]() {
        std::string url = kw.empty()
            ? ("/api/drama/browse?source=" + url_encode(src.key) + "&page=" + std::to_string(page))
            : ("/api/drama/search?source=" + url_encode(src.key) + "&q=" + url_encode(kw) + "&page=" + std::to_string(page));
        HttpResponse r = http_get(url, 18);
        std::vector<MediaItem> items;
        bool has_more = false;
        std::string err;
        if (!r.ok()) {
            err = r.error.empty() ? ("HTTP " + std::to_string(r.status)) : r.error;
        } else {
            cJSON* root = cJSON_Parse(r.body.c_str());
            if (root) {
                cJSON* arr = cJSON_GetObjectItem(root, "items");
                if (!cJSON_IsArray(arr)) arr = cJSON_GetObjectItem(root, "results");
                if (!cJSON_IsArray(arr)) arr = cJSON_GetObjectItem(root, "list");
                parse_drama_items(arr, src.key, src.name, items);
                has_more = cJSON_IsTrue(cJSON_GetObjectItem(root, "has_more"));
                cJSON_Delete(root);
            }
        }
        async_run_on_main([src, req_gen, items = std::move(items), page, has_more, err]() mutable {
            if (req_gen != g_drama_req_gen.load()) return;
            g_drama_list = std::move(items);
            g_drama_page = page;
            g_drama_has_more = has_more;
            if (g_subtab == 1 && !g_in_episodes) {
                g_focus = std::clamp(g_focus, 0, std::max(0, static_cast<int>(g_drama_list.size()) - 1));
                g_scroll = std::min(g_scroll, g_focus);
            }
            if (!err.empty()) g_status = src.name + " 加载失败: " + err;
            else g_status = src.name + " · 第" + std::to_string(page) + "页 · " + std::to_string(g_drama_list.size()) + " 部";
        });
    });
}

static void fetch_media_episodes(const MediaItem& m) {
    uint64_t req_gen = ++g_ep_req_gen;
    g_cur_media = m;
    g_media_lines.clear();
    g_cur_line_idx = 0;
    g_line_picker_open = false;
    g_episodes.clear();
    g_in_episodes = true;
    g_focus = 0; g_scroll = 0;
    g_status = "加载剧集列表...";
    async_run([m, req_gen]() {
        std::string url;
        int timeout_s = 20;
        if (m.kind == "drama") {
            url = "/api/drama/series?source=" + url_encode(m.source) + "&id=" + url_encode(m.id);
        } else if (m.api_kind == "ext_module") {
            std::string sid = m.raw_source_id.empty() ? m.id : m.raw_source_id;
            url = "/api/sources/detail?source=" + url_encode(m.source) + "&id=" + url_encode(sid);
            timeout_s = 24;
        } else {
            url = "/api/anime/detail?source=" + url_encode(m.source) + "&id=" + url_encode(m.id);
        }
        HttpResponse r = http_get(url, timeout_s);
        std::vector<PlayLine> lines;
        int best_line = 0;
        std::string err;
        if (!r.ok()) {
            err = r.error.empty() ? ("HTTP " + std::to_string(r.status)) : r.error;
        } else {
            cJSON* root = cJSON_Parse(r.body.c_str());
            if (root) {
                auto parse_ep_arr = [&](cJSON* arr, std::vector<EpisodeItem>& out_eps) {
                    if (!cJSON_IsArray(arr)) return;
                    int n = cJSON_GetArraySize(arr);
                    for (int i = 0; i < n; ++i) {
                        cJSON* it = cJSON_GetArrayItem(arr, i);
                        EpisodeItem e;
                        std::string vidx = json_str(it, "vid_index");
                        e.title = json_str(it, "title");
                        if (e.title.empty()) e.title = json_str(it, "name");
                        if (m.kind == "drama" && !vidx.empty()) {
                            e.title = "第" + vidx + "集 " + e.title;
                        } else if (e.title.empty()) {
                            e.title = "第" + std::to_string(i + 1) + "集";
                        }
                        e.url = json_str(it, "url");
                        if (e.url.empty()) e.url = json_str(it, "play_url");
                        if (e.url.empty()) e.url = json_str(it, "videoUrl");
                        e.raw_page = json_str(it, "page_url");
                        if (e.raw_page.empty()) e.raw_page = json_str(it, "pageUrl");
                        e.vid = json_str(it, "vid");
                        e.ep_index = i;
                        if (m.api_kind == "ext_module") {
                            char* cj = cJSON_PrintUnformatted(it);
                            if (cj) {
                                e.raw_chapter_json = cj;
                                std::free(cj);
                            }
                            e.need_resolve = true;
                        } else {
                            e.need_resolve = cJSON_IsTrue(cJSON_GetObjectItem(it, "need_resolve"));
                        }
                        if (!e.url.empty() || !e.raw_page.empty() || !e.vid.empty() || !e.raw_chapter_json.empty()) {
                            out_eps.push_back(std::move(e));
                        }
                    }
                };
                if (m.kind == "drama") {
                    PlayLine pl;
                    pl.name = m.source_name.empty() ? m.source : m.source_name;
                    pl.is_m3u8 = true;
                    parse_ep_arr(cJSON_GetObjectItem(root, "episodes"), pl.episodes);
                    if (!pl.episodes.empty()) lines.push_back(std::move(pl));
                } else if (m.api_kind == "ext_module") {
                    PlayLine pl;
                    pl.name = m.source_name.empty() ? m.source : m.source_name;
                    pl.is_m3u8 = true;
                    parse_ep_arr(cJSON_GetObjectItem(root, "chapters"), pl.episodes);
                    if (!pl.episodes.empty()) lines.push_back(std::move(pl));
                } else {
                    cJSON* jlines = cJSON_GetObjectItem(root, "lines");
                    if (cJSON_IsArray(jlines) && cJSON_GetArraySize(jlines) > 0) {
                        int ln = cJSON_GetArraySize(jlines);
                        bool picked_m3u8 = false;
                        for (int i = 0; i < ln; ++i) {
                            cJSON* l = cJSON_GetArrayItem(jlines, i);
                            PlayLine pl;
                            pl.name = json_str(l, "name", ("线路 " + std::to_string(i + 1)).c_str());
                            pl.is_m3u8 = cJSON_IsTrue(cJSON_GetObjectItem(l, "is_m3u8"));
                            parse_ep_arr(cJSON_GetObjectItem(l, "episodes"), pl.episodes);
                            if (!pl.episodes.empty()) {
                                if (!picked_m3u8 && pl.is_m3u8) {
                                    best_line = static_cast<int>(lines.size());
                                    picked_m3u8 = true;
                                }
                                lines.push_back(std::move(pl));
                            }
                        }
                    } else {
                        PlayLine pl;
                        pl.name = "默认线路";
                        parse_ep_arr(cJSON_GetObjectItem(root, "episodes"), pl.episodes);
                        if (!pl.episodes.empty()) lines.push_back(std::move(pl));
                    }
                }
                cJSON_Delete(root);
            }
        }
        async_run_on_main([req_gen, lines = std::move(lines), best_line, err]() mutable {
            if (req_gen != g_ep_req_gen.load()) return;
            g_media_lines = std::move(lines);
            if (!g_media_lines.empty()) {
                g_cur_line_idx = std::clamp(best_line, 0, static_cast<int>(g_media_lines.size()) - 1);
                g_episodes = g_media_lines[g_cur_line_idx].episodes;
            } else {
                g_cur_line_idx = 0;
                g_episodes.clear();
            }
            g_focus = std::clamp(g_focus, 0, std::max(0, static_cast<int>(g_episodes.size()) - 1));
            g_scroll = std::min(g_scroll, g_focus);
            if (!err.empty()) {
                g_status = "加载剧集失败: " + err;
            } else if (g_episodes.empty()) {
                g_status = "未获取到剧集";
            } else if (g_media_lines.size() > 1) {
                g_status = "共 " + std::to_string(g_media_lines.size()) + " 条线路 · " + std::to_string(g_episodes.size()) + " 集";
            } else {
                g_status = "共 " + std::to_string(g_episodes.size()) + " 集";
            }
        });
    });
}

static void activate_episode(int idx, bool keep_orient = false) {
    if (idx < 0 || idx >= static_cast<int>(g_episodes.size())) return;
    g_cur_ep_idx = idx;
    if (!keep_orient) {
        g_video_portrait = (g_cur_media.kind == "drama" || g_cur_media.source == "jinguoduanju");
    }
    const auto& ep = g_episodes[idx];
    std::string full_title = g_cur_media.title + " · " + ep.title;
    if (g_cur_media.kind == "drama") {
        // Check direct play_url FIRST so cms_* short drama sources don't hit /api/drama/stream?vid=cmsurl:1
        if (!ep.url.empty()) {
            start_video_from_raw_url(ep.url, full_title);
        } else if (!ep.vid.empty()) {
            std::string stream_path = "/api/drama/stream?vid=" + url_encode(ep.vid) +
                                      "&sid=" + url_encode(g_cur_media.id) + "&quality=auto";
            start_video_from_raw_url(stream_path, full_title);
        } else {
            ui_toast("该集暂无播放地址", C_ERR);
        }
    } else if (g_cur_media.api_kind == "ext_module") {
        stop_video_playback(true);
        ui_toast("正在解析播放线路...", C_GOLD, 2.5f);
        std::string src_key = g_cur_media.source;
        std::string drama_id = g_cur_media.raw_source_id.empty() ? g_cur_media.id : g_cur_media.raw_source_id;
        std::string ch_json = ep.raw_chapter_json;
        int ep_index = ep.ep_index;
        std::string fallback_url = ep.url;
        async_run([src_key, drama_id, ch_json, ep_index, fallback_url, full_title]() {
            cJSON* req = cJSON_CreateObject();
            cJSON_AddStringToObject(req, "source", src_key.c_str());
            cJSON_AddStringToObject(req, "dramaId", drama_id.c_str());
            cJSON* ch_obj = ch_json.empty() ? nullptr : cJSON_Parse(ch_json.c_str());
            cJSON_AddItemToObject(req, "chapter", ch_obj ? ch_obj : cJSON_CreateObject());
            cJSON_AddNumberToObject(req, "index", ep_index);
            char* raw = cJSON_PrintUnformatted(req);
            cJSON_Delete(req);
            std::string body = raw ? raw : "{}";
            if (raw) std::free(raw);

            HttpResponse r = http_post_json("/api/sources/resolve", body, 22);
            std::string u, ref, ua, cookie, err;
            if (r.ok()) {
                cJSON* root = cJSON_Parse(r.body.c_str());
                if (root) {
                    u = json_str(root, "url");
                    ref = json_str(root, "referer");
                    ua = json_str(root, "userAgent");
                    cookie = json_str(root, "cookie");
                    if (cookie.empty()) {
                        cJSON* creds = cJSON_GetObjectItem(root, "credentials");
                        if (cJSON_IsObject(creds)) cookie = json_str(creds, "cookie");
                    }
                    if (u.empty()) {
                        cJSON* vars = cJSON_GetObjectItem(root, "variants");
                        if (cJSON_IsArray(vars) && cJSON_GetArraySize(vars) > 0) {
                            cJSON* v0 = cJSON_GetArrayItem(vars, 0);
                            u = json_str(v0, "url");
                            if (ref.empty()) ref = json_str(v0, "referer");
                            if (ua.empty()) ua = json_str(v0, "userAgent");
                            if (cookie.empty()) cookie = json_str(v0, "cookie");
                        }
                    }
                    if (u.empty()) err = json_str(root, "error");
                    cJSON_Delete(root);
                }
            } else {
                err = r.error.empty() ? ("HTTP " + std::to_string(r.status)) : r.error;
            }
            if (u.empty()) u = fallback_url;
            std::string stream_url;
            if (!u.empty()) {
                stream_url = "/api/sources/stream?source=" + url_encode(src_key) + "&url=" + url_encode(u);
                if (!ref.empty()) stream_url += "&referer=" + url_encode(ref);
                if (!ua.empty()) stream_url += "&ua=" + url_encode(ua);
                if (!cookie.empty()) stream_url += "&cookie=" + url_encode(cookie);
            }
            async_run_on_main([stream_url, err, full_title]() {
                if (!stream_url.empty()) {
                    start_video_from_raw_url(stream_url, full_title);
                } else {
                    ui_toast(err.empty() ? "解析播放地址失败" : ("解析失败: " + err), C_ERR, 3.5f);
                }
            });
        });
    } else if (ep.need_resolve || (ep.url.empty() && !ep.raw_page.empty())) {
        std::string pg = ep.raw_page.empty() ? ep.url : ep.raw_page;
        stop_video_playback(true);
        ui_toast("正在解析真实播放地址...", C_GOLD, 2.0f);
        async_run([pg, full_title]() {
            HttpResponse r = http_get("/api/anime/resolve?url=" + url_encode(pg), 18);
            std::string u;
            std::string mode;
            if (r.ok()) {
                cJSON* root = cJSON_Parse(r.body.c_str());
                if (root) {
                    u = json_str(root, "url");
                    if (u.empty()) u = json_str(root, "video_url");
                    mode = json_str(root, "mode");
                    cJSON_Delete(root);
                }
            }
            async_run_on_main([u, mode, full_title]() {
                if (mode == "iframe") {
                    ui_toast("此线路仅支持网页 iframe，请按 □ 换线路/源", C_WARN, 3.0f);
                } else if (!u.empty()) {
                    start_video_from_raw_url(u, full_title);
                } else {
                    ui_toast("解析播放地址失败", C_ERR);
                }
            });
        });
    } else if (!ep.url.empty()) {
        start_video_from_raw_url(ep.url, full_title);
    }
}

static void fetch_music(int src, const std::string& kw = "") {
    g_music_loaded = true;
    g_music_src = src;
    g_status = "加载曲库...";
    async_run([src, kw]() {
        std::string url;
        if (src == 0) url = "/api/music/list";
        else if (src == 1) url = "/api/ncm/daily";
        else url = "/api/ncm/search?q=" + url_encode(kw);
        HttpResponse r = http_get(url, 18);
        std::vector<TrackItem> list;
        if (r.ok()) {
            cJSON* root = cJSON_Parse(r.body.c_str());
            if (root) {
                cJSON* arr = cJSON_GetObjectItem(root, "tracks");
                if (cJSON_IsArray(arr)) {
                    int n = cJSON_GetArraySize(arr);
                    for (int i = 0; i < n; ++i) {
                        cJSON* it = cJSON_GetArrayItem(arr, i);
                        TrackItem t;
                        t.path = json_str(it, "path");
                        t.id = json_str(it, "ncm_id");
                        if (t.id.empty()) t.id = json_str(it, "id");
                        if (t.id.empty() && t.path.rfind("ncm:", 0) == 0) t.id = t.path.substr(4);
                        t.title = json_str(it, "title", json_str(it, "name", "未知曲目").c_str());
                        t.artist = json_str(it, "artist");
                        t.cover = json_str(it, "cover");
                        t.is_ncm = (src != 0) || t.path.empty() || (t.path.rfind("ncm:", 0) == 0);
                        list.push_back(std::move(t));
                    }
                }
                cJSON_Delete(root);
            }
        }
        async_run_on_main([list = std::move(list)]() mutable {
            g_tracks = std::move(list);
            g_tracks_gen++;
            g_cur_track_idx = -1;
            if (g_subtab == 2) {
                g_focus = std::clamp(g_focus, 0, std::max(0, static_cast<int>(g_tracks.size()) - 1));
                g_scroll = std::min(g_scroll, g_focus);
            }
            g_status = "共 " + std::to_string(g_tracks.size()) + " 首";
        });
    });
}

static void close_media_modals() {
    g_src_picker_open = false;
    g_cat_picker_open = false;
    g_line_picker_open = false;
}

static unsigned int badge_color_for(const VideoSource& s) {
    if (s.api_kind == "maccms" || s.api_kind == "drama_cms") return C_GOLD;
    if (s.api_kind == "kazumi") return RGBA8(116, 185, 232, 255);
    if (s.api_kind == "drama_native") return C_OK;
    if (s.adult) return C_WARN;
    return C_PEARL;
}

static void draw_video_source_picker(const InputState& in, bool is_drama) {
    auto& srcs = is_drama ? g_drama_sources : g_anime_sources;
    int& cur_idx = is_drama ? g_drama_src_idx : g_anime_src_idx;
    int total = static_cast<int>(srcs.size());

    ui_rect(0, 0, SCREEN_W, SCREEN_H, RGBA8(4, 6, 10, 198));
    ui_card(140, 54, 680, 438, true);
    std::string hdr = (is_drama ? "选择短剧源 (共 " : "选择影视源 (共 ") +
                      std::to_string(total) + " 个 · L/R 翻页 · ○ 关闭)";
    ui_text(164, 70, C_GOLD, 18, hdr);

    if (in.is_pressed(SCE_CTRL_CIRCLE)) { g_src_picker_open = false; return; }
    if (total == 0) return;

    if (in.is_pressed(SCE_CTRL_DOWN) && g_src_picker_focus + 1 < total) g_src_picker_focus++;
    if (in.is_pressed(SCE_CTRL_UP) && g_src_picker_focus > 0) g_src_picker_focus--;
    if (in.is_pressed(SCE_CTRL_RTRIGGER)) g_src_picker_focus = std::min(total - 1, g_src_picker_focus + 7);
    if (in.is_pressed(SCE_CTRL_LTRIGGER)) g_src_picker_focus = std::max(0, g_src_picker_focus - 7);
    g_src_picker_focus = std::clamp(g_src_picker_focus, 0, total - 1);

    auto pick_idx = [&](int idx) {
        cur_idx = idx;
        g_src_picker_open = false;
        if (is_drama) {
            g_drama_kw.clear();
            fetch_drama("", 1);
        } else {
            g_cur_cat_idx = 0;
            std::string keep_kw = (srcs[idx].api_kind == "kazumi" && !g_anime_kw.empty()) ? g_anime_kw : "";
            fetch_anime(keep_kw, 1);
        }
    };

    if (in.is_pressed(SCE_CTRL_CROSS)) {
        pick_idx(g_src_picker_focus);
        return;
    }

    constexpr int visible = 8;
    if (g_src_picker_focus < g_src_picker_scroll) g_src_picker_scroll = g_src_picker_focus;
    if (g_src_picker_focus >= g_src_picker_scroll + visible) g_src_picker_scroll = g_src_picker_focus - visible + 1;

    float y = 108;
    for (int i = g_src_picker_scroll; i < std::min(total, g_src_picker_scroll + visible); ++i) {
        bool foc = (i == g_src_picker_focus);
        bool cur = (i == cur_idx);
        const auto& s = srcs[i];
        ui_card(164, y, 632, 40, foc);
        std::string label = (cur ? "● " : "  ") + s.name;
        ui_text(180, y + 10, cur ? C_OK : (foc ? C_GOLD : C_PEARL), 16, ui_truncate(label, 16, 470));
        std::string btxt = "[" + s.badge + "]";
        int bw = ui_text_width(13, btxt);
        ui_text(780 - bw, y + 12, badge_color_for(s), 13, btxt);
        if (in.hit(164, static_cast<int>(y), 632, 40)) {
            ui_consume_touch();
            g_src_picker_focus = i;
            pick_idx(i);
            return;
        }
        y += 44;
    }
    if (in.touch_tap && (in.tx < 140 || in.tx >= 820 || in.ty < 54 || in.ty >= 492)) {
        ui_consume_touch();
        g_src_picker_open = false;
    }
}

static void draw_cat_picker(const InputState& in) {
    int total = static_cast<int>(g_cur_cats.size());
    ui_rect(0, 0, SCREEN_W, SCREEN_H, RGBA8(4, 6, 10, 198));
    ui_card(180, 68, 600, 410, true);
    ui_text(204, 86, C_GOLD, 18, "选择分类 (共 " + std::to_string(total) + " 项 · ○ 关闭)");
    if (in.is_pressed(SCE_CTRL_CIRCLE)) { g_cat_picker_open = false; return; }
    if (total == 0) return;

    if (in.is_pressed(SCE_CTRL_DOWN) && g_cat_picker_focus + 1 < total) g_cat_picker_focus++;
    if (in.is_pressed(SCE_CTRL_UP) && g_cat_picker_focus > 0) g_cat_picker_focus--;
    if (in.is_pressed(SCE_CTRL_RTRIGGER)) g_cat_picker_focus = std::min(total - 1, g_cat_picker_focus + 7);
    if (in.is_pressed(SCE_CTRL_LTRIGGER)) g_cat_picker_focus = std::max(0, g_cat_picker_focus - 7);
    g_cat_picker_focus = std::clamp(g_cat_picker_focus, 0, total - 1);

    auto pick_cat = [&](int idx) {
        g_cur_cat_idx = idx;
        g_cat_picker_open = false;
        g_anime_kw.clear();
        fetch_anime("", 1);
    };
    if (in.is_pressed(SCE_CTRL_CROSS)) {
        pick_cat(g_cat_picker_focus);
        return;
    }

    constexpr int visible = 7;
    if (g_cat_picker_focus < g_cat_picker_scroll) g_cat_picker_scroll = g_cat_picker_focus;
    if (g_cat_picker_focus >= g_cat_picker_scroll + visible) g_cat_picker_scroll = g_cat_picker_focus - visible + 1;

    float y = 124;
    for (int i = g_cat_picker_scroll; i < std::min(total, g_cat_picker_scroll + visible); ++i) {
        bool foc = (i == g_cat_picker_focus);
        bool cur = (i == g_cur_cat_idx);
        ui_card(204, y, 552, 40, foc);
        ui_text(222, y + 10, cur ? C_OK : (foc ? C_GOLD : C_PEARL), 16,
                ui_truncate((cur ? "● " : "  ") + g_cur_cats[i].name, 16, 510));
        if (in.hit(204, static_cast<int>(y), 552, 40)) {
            ui_consume_touch();
            g_cat_picker_focus = i;
            pick_cat(i);
            return;
        }
        y += 45;
    }
    if (in.touch_tap && (in.tx < 180 || in.tx >= 780 || in.ty < 68 || in.ty >= 478)) {
        ui_consume_touch();
        g_cat_picker_open = false;
    }
}

static void draw_line_picker(const InputState& in) {
    int total = static_cast<int>(g_media_lines.size());
    ui_rect(0, 0, SCREEN_W, SCREEN_H, RGBA8(4, 6, 10, 198));
    ui_card(180, 68, 600, 410, true);
    ui_text(204, 86, C_GOLD, 18, "选择播放线路 (共 " + std::to_string(total) + " 条 · ○ 关闭)");
    if (in.is_pressed(SCE_CTRL_CIRCLE)) { g_line_picker_open = false; return; }
    if (total == 0) return;

    if (in.is_pressed(SCE_CTRL_DOWN) && g_line_picker_focus + 1 < total) g_line_picker_focus++;
    if (in.is_pressed(SCE_CTRL_UP) && g_line_picker_focus > 0) g_line_picker_focus--;
    if (in.is_pressed(SCE_CTRL_RTRIGGER)) g_line_picker_focus = std::min(total - 1, g_line_picker_focus + 7);
    if (in.is_pressed(SCE_CTRL_LTRIGGER)) g_line_picker_focus = std::max(0, g_line_picker_focus - 7);
    g_line_picker_focus = std::clamp(g_line_picker_focus, 0, total - 1);

    auto pick_line = [&](int idx) {
        g_cur_line_idx = idx;
        g_episodes = g_media_lines[idx].episodes;
        g_focus = 0; g_scroll = 0;
        g_line_picker_open = false;
        g_status = "线路: " + g_media_lines[idx].name + " · " + std::to_string(g_episodes.size()) + " 集";
    };
    if (in.is_pressed(SCE_CTRL_CROSS)) {
        pick_line(g_line_picker_focus);
        return;
    }

    constexpr int visible = 7;
    if (g_line_picker_focus < g_line_picker_scroll) g_line_picker_scroll = g_line_picker_focus;
    if (g_line_picker_focus >= g_line_picker_scroll + visible) g_line_picker_scroll = g_line_picker_focus - visible + 1;

    float y = 124;
    for (int i = g_line_picker_scroll; i < std::min(total, g_line_picker_scroll + visible); ++i) {
        bool foc = (i == g_line_picker_focus);
        bool cur = (i == g_cur_line_idx);
        const auto& pl = g_media_lines[i];
        ui_card(204, y, 552, 40, foc);
        ui_text(222, y + 10, cur ? C_OK : (foc ? C_GOLD : C_PEARL), 16,
                ui_truncate((cur ? "● " : "  ") + pl.name, 16, 360));
        std::string info = std::to_string(pl.episodes.size()) + " 集" + (pl.is_m3u8 ? " · 直链" : " · 解析");
        int iw = ui_text_width(13, info);
        ui_text(740 - iw, y + 12, pl.is_m3u8 ? C_GOLD : C_MUTED, 13, info);
        if (in.hit(204, static_cast<int>(y), 552, 40)) {
            ui_consume_touch();
            g_line_picker_focus = i;
            pick_line(i);
            return;
        }
        y += 45;
    }
    if (in.touch_tap && (in.tx < 180 || in.tx >= 780 || in.ty < 68 || in.ty >= 478)) {
        ui_consume_touch();
        g_line_picker_open = false;
    }
}

}  // namespace

void mod_media_init() {}

void mod_media_shutdown() {
    stop_video_playback();
    stop_music();
}

bool mod_media_is_fullscreen() {
    return g_video_active || g_music_pocket_lock.load();
}

bool mod_media_wants_lr() {
    return g_video_active || g_music_pocket_lock.load() ||
           g_src_picker_open || g_cat_picker_open || g_line_picker_open;
}

void mod_media_draw_mini_bar() {
    if (!g_music_playing.load()) return;
    std::string t;
    {
        std::lock_guard<std::mutex> lk(g_music_mtx);
        t = g_now_title;
    }
    ui_rect(18, SCREEN_H - 34, 340, 26, RGBA8(16, 20, 30, 225));
    ui_border(18, SCREEN_H - 34, 340, 26, C_GOLD_DIM, 1.0f);
    std::string tag = (g_music_paused.load() ? "❚❚ " : "♪ ") + t;
    ui_text(28, SCREEN_H - 28, C_GOLD, 13, ui_truncate(tag, 13, 320));
}

void mod_media_update_draw(const InputState& in) {
    if (g_music_pocket_lock.load()) {
        sceKernelPowerTick(SCE_KERNEL_POWER_TICK_DISABLE_AUTO_SUSPEND);
        ui_rect(0, 0, SCREEN_W, SCREEN_H, RGBA8(0, 0, 0, 255));
        std::string t;
        {
            std::lock_guard<std::mutex> lk(g_music_mtx);
            t = g_now_title;
        }
        ui_text_center(0, 232, SCREEN_W, RGBA8(212, 180, 131, 95), 22, ui_truncate(t, 22, 600));
        ui_text_center(0, 268, SCREEN_W, RGBA8(141, 150, 168, 70), 14,
                       "口袋熄屏锁 · L 上一首 / R 下一首 / Start 暂停 / Select 唤醒");
        if (in.is_pressed(SCE_CTRL_SELECT) || in.is_pressed(SCE_CTRL_CIRCLE)) g_music_pocket_lock.store(false);
        if (in.is_pressed(SCE_CTRL_START)) g_music_paused.store(!g_music_paused.load());
        if (in.is_pressed(SCE_CTRL_LTRIGGER) && !g_tracks.empty()) {
            int base = (g_cur_track_idx >= 0) ? g_cur_track_idx : 0;
            play_track_index((base + static_cast<int>(g_tracks.size()) - 1) % static_cast<int>(g_tracks.size()));
        }
        if (in.is_pressed(SCE_CTRL_RTRIGGER) && !g_tracks.empty()) {
            int base = (g_cur_track_idx >= 0) ? g_cur_track_idx : -1;
            play_track_index((base + 1) % static_cast<int>(g_tracks.size()));
        }
        return;
    }

    // 2. Fullscreen SceAvPlayer Local Segmented Mini-MP4 View (NV12 YUV420P2_CSC0 + explicit y_stride)
    if (g_video_active) {
        sceKernelPowerTick(SCE_KERNEL_POWER_TICK_DISABLE_AUTO_SUSPEND);
        ui_rect(0, 0, SCREEN_W, SCREEN_H, RGBA8(0, 0, 0, 255));
        uint64_t cur_gen = g_video_gen.load();
        int cur_seg = g_vid_cur_seg.load();
        int ready_local = g_vid_ready_local.load();
        bool srv_done = g_vid_server_done.load();

        auto finish_episode_or_next = [&]() {
            if (g_vid_session_expired.load()) {
                ui_toast("转码会话已过期，请重播或按 L/R 恢复", C_WARN, 3.0f);
                stop_video_playback(true);
                return;
            }
            if (g_cur_ep_idx >= 0 && g_cur_ep_idx + 1 < static_cast<int>(g_episodes.size())) {
                int next_ep = g_cur_ep_idx + 1;
                ui_toast("自动播放下一集: " + g_episodes[next_ep].title, C_GOLD, 2.5f);
                activate_episode(next_ep, true);
                return;
            }
            ui_toast("全集播放完毕", C_GOLD, 2.5f);
            stop_video_playback(true);
        };

        if (!av_handle_valid(g_av_player)) {
            if (cur_seg < ready_local) {
                if (open_av_segment(cur_gen, cur_seg)) {
                    if (g_av_audio_th < 0) {
                        g_av_audio_stop.store(false);
                        g_av_audio_th = sceKernelCreateThread("nv_av_aud", av_audio_thread, 0x10000100, 0x20000, 0, 0, nullptr);
                        if (g_av_audio_th >= 0) sceKernelStartThread(g_av_audio_th, 0, nullptr);
                    }
                } else {
                    stop_video_playback(true);
                    return;
                }
            } else if (srv_done && cur_seg >= ready_local && ready_local > 0) {
                finish_episode_or_next();
                return;
            }
        }

        bool seg_ended = false;
        bool seg_failed = false;
        int32_t fail_evt = 0;
        if (av_handle_valid(g_av_player)) {
            std::lock_guard<std::mutex> hlk(g_av_handle_mtx);
            bool active = (sceAvPlayerIsActive(g_av_player) != SCE_FALSE);
            if (active) {
                g_av_seg_seen_active = true;
                g_av_seg_cur_ms = sceAvPlayerCurrentTime(g_av_player);
                SceAvPlayerFrameInfo vinfo{};
                if (sceAvPlayerGetVideoData(g_av_player, &vinfo) && vinfo.pData) {
                    uint32_t vw = vinfo.details.video.width;
                    uint32_t vh = vinfo.details.video.height;
                    if (vw >= 2 && vh >= 2 && (vw & 1u) == 0 && (vh & 1u) == 0) {
                        if (!g_av_tex[0] || !g_av_tex[1] || vw != g_av_w || vh != g_av_h) {
                            vita2d_texture* t0 = vita2d_create_empty_texture_format(vw, vh, SCE_GXM_TEXTURE_FORMAT_YVU420P2_CSC1);
                            vita2d_texture* t1 = t0 ? vita2d_create_empty_texture_format(vw, vh, SCE_GXM_TEXTURE_FORMAT_YVU420P2_CSC1) : nullptr;
                            if (t0 && t1) {
                                for (int i = 0; i < 2; ++i) {
                                    if (g_av_tex[i]) ui_defer_free_texture(g_av_tex[i]);
                                }
                                g_av_tex[0] = t0;
                                g_av_tex[1] = t1;
                                g_av_w = vw;
                                g_av_h = vh;
                                g_av_tex_idx = 0;
                            } else {
                                if (t0) ui_defer_free_texture(t0);
                                if (t1) ui_defer_free_texture(t1);
                            }
                        }
                        int write_idx = 1 - g_av_tex_idx;
                        vita2d_texture* target = g_av_tex[write_idx];
                        if (target) {
                            uint8_t* dst = static_cast<uint8_t*>(vita2d_texture_get_datap(target));
                            if (dst) {
                                // CRITICAL: NEVER use vita2d_texture_get_stride() for YUV420P2_CSC0 (returns vw*4).
                                uint32_t y_stride = (vw + 7u) & ~7u;
                                if (y_stride == vw) {
                                    std::memcpy(dst, vinfo.pData, static_cast<size_t>(vw) * vh * 3 / 2);
                                } else {
                                    for (uint32_t r = 0; r < vh; ++r) {
                                        std::memcpy(dst + r * y_stride, vinfo.pData + r * vw, vw);
                                    }
                                    uint8_t* dst_uv = dst + y_stride * vh;
                                    const uint8_t* src_uv = vinfo.pData + vw * vh;
                                    uint32_t uv_rows = vh / 2;
                                    for (uint32_t r = 0; r < uv_rows; ++r) {
                                        std::memcpy(dst_uv + r * y_stride, src_uv + r * vw, vw);
                                    }
                                }
                                g_av_tex_idx = write_idx;
                            }
                        }
                    }
                }
            } else if (g_av_seg_seen_active) {
                if (!g_video_paused.load()) seg_ended = true;
            } else if (!g_video_paused.load()) {
                uint64_t elapsed = sceKernelGetProcessTimeWide() - g_av_seg_open_us;
                if (elapsed > 8000000ULL) {
                    seg_failed = true;
                    fail_evt = g_vid_last_event.load();
                }
            } else {
                g_av_seg_open_us = sceKernelGetProcessTimeWide();
            }
        }

        if (seg_failed) {
            char ebuf[96];
            std::snprintf(ebuf, sizeof(ebuf), "硬解分片启动超时 (event=%d)", static_cast<int>(fail_evt));
            ui_toast(ebuf, C_ERR, 4.0f);
            stop_video_playback(true);
            return;
        }
        if (seg_ended) {
            int next_seg = cur_seg + 1;
            g_vid_cur_seg.store(next_seg);
            remove_file_async(seg_file_path(cur_gen, cur_seg));
            if (g_vid_server_done.load() && next_seg >= g_vid_ready_local.load()) {
                finish_episode_or_next();
                return;
            }
            if (next_seg < g_vid_ready_local.load()) {
                if (!switch_av_segment_inplace(cur_gen, next_seg)) {
                    stop_video_playback(true);
                    return;
                }
            } else {
                close_av_player_instance();
            }
        }

        vita2d_texture* cur_tex = g_av_tex[g_av_tex_idx];
        if (cur_tex && g_av_w > 0 && g_av_h > 0) {
            float sc = std::min(SCREEN_W / static_cast<float>(g_av_w), SCREEN_H / static_cast<float>(g_av_h));
            vita2d_draw_texture_scale(cur_tex, (SCREEN_W - g_av_w * sc) * 0.5f, (SCREEN_H - g_av_h * sc) * 0.5f, sc, sc);
        } else {
            ui_card(240, 206, 480, 128, true);
            ui_text_center(240, 228, 480, C_GOLD, 19, ui_truncate(g_video_title, 19, 440));
            std::string msg = ready_local == 0 ? get_vid_stage_msg() : "正在缓冲下一分片...";
            ui_text_center(240, 266, 480, C_PEARL, 15, msg);
            ui_text_center(240, 298, 480, C_MUTED, 13, "按 ○ 可随时取消退出");
        }

        if (!av_handle_valid(g_av_player) && cur_tex && cur_seg >= ready_local) {
            ui_rect(350, 244, 260, 44, RGBA8(11, 13, 19, 210));
            ui_border(350, 244, 260, 44, C_GOLD_DIM, 1.0f);
            ui_text_center(350, 256, 260, C_GOLD, 15, "缓冲下一段分片...");
        }

        auto toggle_pause = [&]() {
            if (!av_handle_valid(g_av_player)) return;
            std::lock_guard<std::mutex> hlk(g_av_handle_mtx);
            if (!av_handle_valid(g_av_player)) return;
            bool np = !g_video_paused.load();
            g_video_paused.store(np);
            if (np) sceAvPlayerPause(g_av_player);
            else sceAvPlayerResume(g_av_player);
        };
        auto cur_total_sec = [&]() -> int {
            int seg_base = g_vid_seek_base.load() + seg_start_offset_sec(g_vid_cur_seg.load());
            return seg_base + static_cast<int>(g_av_seg_cur_ms / 1000);
        };
        auto do_seek = [&](int delta_sec) {
            if (g_video_raw_url.empty()) return;
            int target = std::max(0, cur_total_sec() + delta_sec);
            start_video_from_raw_url(g_video_raw_url, g_video_title, target);
        };
        auto toggle_orient = [&]() {
            if (g_video_raw_url.empty()) return;
            g_video_portrait = !g_video_portrait;
            ui_toast(g_video_portrait ? "已切换为竖屏模式" : "已切换为横屏模式", C_GOLD, 2.0f);
            start_video_from_raw_url(g_video_raw_url, g_video_title, cur_total_sec());
        };
        auto play_ep_delta = [&](int delta) {
            int next_ep = g_cur_ep_idx + delta;
            if (g_cur_ep_idx >= 0 && next_ep >= 0 && next_ep < static_cast<int>(g_episodes.size())) {
                ui_toast(delta > 0 ? "切换下一集" : "切换上一集", C_GOLD, 1.8f);
                activate_episode(next_ep, true);
            } else {
                ui_toast(delta > 0 ? "已是最后一集" : "已是第一集", C_MUTED, 1.5f);
            }
        };

        if (in.is_pressed(SCE_CTRL_CROSS)) toggle_pause();
        if (in.is_pressed(SCE_CTRL_TRIANGLE)) g_video_hud = !g_video_hud;
        if (in.is_pressed(SCE_CTRL_RTRIGGER)) { do_seek(30); return; }
        if (in.is_pressed(SCE_CTRL_LTRIGGER)) { do_seek(-30); return; }
        if (in.is_pressed(SCE_CTRL_SQUARE)) { toggle_orient(); return; }
        if (in.is_pressed(SCE_CTRL_RIGHT)) { play_ep_delta(1); return; }
        if (in.is_pressed(SCE_CTRL_LEFT)) { play_ep_delta(-1); return; }
        if (in.is_pressed(SCE_CTRL_CIRCLE)) { stop_video_playback(true); return; }

        if (in.is_tap && (!g_video_hud || in.touch_release_y < SCREEN_H - 58)) {
            g_video_hud = !g_video_hud;
        }

        if (g_video_hud) {
            ui_rect(0, SCREEN_H - 54, SCREEN_W, 54, RGBA8(11, 13, 19, 232));
            ui_rect(0, SCREEN_H - 54, SCREEN_W, 1, C_GOLD_DIM);
            int sec = cur_total_sec();
            std::string ts = fmt_mmss(static_cast<float>(sec));
            std::string ep_str = (g_cur_ep_idx >= 0 && !g_episodes.empty())
                ? ("第" + std::to_string(g_cur_ep_idx + 1) + "/" + std::to_string(g_episodes.size()) + "集")
                : ("段 " + std::to_string(cur_seg + 1));
            std::string orient_str = g_video_portrait ? "竖屏" : "横屏";
            ui_text(14, SCREEN_H - 42, C_PEARL, 14, ui_truncate(g_video_title, 14, 344));
            ui_text(14, SCREEN_H - 22, C_GOLD, 12, ts + " · " + ep_str + " · " + orient_str);

            ui_button(370, SCREEN_H - 44, 82, 34, "L -30s", false);
            ui_button(460, SCREEN_H - 44, 98, 34, g_video_paused.load() ? "× 播放" : "× 暂停", true, true);
            ui_button(566, SCREEN_H - 44, 82, 34, "R +30s", false);
            ui_button(656, SCREEN_H - 44, 92, 34, "→ 下集", false);
            ui_button(756, SCREEN_H - 44, 106, 34, g_video_portrait ? "□ 切横屏" : "□ 切竖屏", false);
            ui_button(870, SCREEN_H - 44, 78, 34, "○ 退出", false);
            if (in.hit(370, SCREEN_H - 44, 82, 34)) { ui_consume_touch(); do_seek(-30); return; }
            if (in.hit(460, SCREEN_H - 44, 98, 34)) { ui_consume_touch(); toggle_pause(); }
            if (in.hit(566, SCREEN_H - 44, 82, 34)) { ui_consume_touch(); do_seek(30); return; }
            if (in.hit(656, SCREEN_H - 44, 92, 34)) { ui_consume_touch(); play_ep_delta(1); return; }
            if (in.hit(756, SCREEN_H - 44, 106, 34)) { ui_consume_touch(); toggle_orient(); return; }
            if (in.hit(870, SCREEN_H - 44, 78, 34)) { ui_consume_touch(); stop_video_playback(true); return; }
        }
        return;
    }

    const bool any_modal = g_src_picker_open || g_cat_picker_open || g_line_picker_open;
    const char* stabs[3] = {"番剧 / 影视", "短剧剧场", "无损音乐"};
    for (int i = 0; i < 3; ++i) {
        ui_button(24 + i * 168, 60, 156, 32, stabs[i], g_subtab == i, g_subtab == i);
        if (!any_modal && in.hit(24 + i * 168, 60, 156, 32)) {
            ui_consume_touch();
            close_media_modals();
            g_subtab = i;
            g_in_episodes = false;
            g_focus = 0;
            g_scroll = 0;
            return;
        }
    }
    if (g_subtab != 2) {
        ui_text(536, 68, C_MUTED, 14, ui_truncate(g_status, 14, 400));
    }

    if (g_in_episodes) {
        if (g_line_picker_open) {
            draw_line_picker(in);
            return;
        }
        bool multi_line = g_media_lines.size() > 1;
        int title_max_w = multi_line ? 610 : 880;
        ui_text(24, 104, C_GOLD, 19, ui_truncate(g_cur_media.title, 19, title_max_w));
        if (multi_line) {
            std::string lname = g_media_lines[std::clamp(g_cur_line_idx, 0, static_cast<int>(g_media_lines.size()) - 1)].name;
            std::string lbtn = "□ 线路: " + lname + " (" + std::to_string(g_cur_line_idx + 1) + "/" + std::to_string(g_media_lines.size()) + ")";
            ui_button(650, 99, 286, 32, ui_truncate(lbtn, 13, 270), false, true);
            if (in.is_pressed(SCE_CTRL_SQUARE) || in.hit(650, 99, 286, 32)) {
                ui_consume_touch();
                g_line_picker_focus = g_cur_line_idx;
                g_line_picker_scroll = std::max(0, g_line_picker_focus - 3);
                g_line_picker_open = true;
                return;
            }
        }
        if (in.is_pressed(SCE_CTRL_CIRCLE)) {
            close_media_modals();
            g_in_episodes = false;
            g_focus = 0;
            g_scroll = 0;
            return;
        }
        int total = static_cast<int>(g_episodes.size());
        if (in.is_pressed(SCE_CTRL_DOWN) && g_focus + 1 < total) g_focus++;
        if (in.is_pressed(SCE_CTRL_UP) && g_focus > 0) g_focus--;
        if (in.is_pressed(SCE_CTRL_RIGHT) && total > 0) g_focus = std::min(total - 1, g_focus + 7);
        if (in.is_pressed(SCE_CTRL_LEFT) && total > 0) g_focus = std::max(0, g_focus - 7);
        g_focus = std::clamp(g_focus, 0, std::max(0, total - 1));
        if (in.is_pressed(SCE_CTRL_CROSS) && g_focus >= 0 && g_focus < total) {
            activate_episode(g_focus);
            return;
        }
        constexpr int visible = 7;
        if (g_focus < g_scroll) g_scroll = g_focus;
        if (g_focus >= g_scroll + visible) g_scroll = g_focus - visible + 1;
        float y = 140;
        for (int i = g_scroll; i < std::min(total, g_scroll + visible); ++i) {
            bool foc = (i == g_focus);
            ui_card(24, y, SCREEN_W - 48, 46, foc);
            ui_text(40, y + 12, foc ? C_GOLD : C_PEARL, 16, ui_truncate(g_episodes[i].title, 16, 760));
            if (in.hit(24, static_cast<int>(y), SCREEN_W - 48, 46)) {
                ui_consume_touch();
                g_focus = i;
                activate_episode(i);
                return;
            }
            y += 52;
        }
        ui_text(24, SCREEN_H - 30, C_MUTED, 13,
                multi_line ? "× 播放  |  □ 换线路  |  ←/→ ±7集  |  ○ 返回  |  L/R 切顶部栏目"
                           : "× 播放  |  ←/→ ±7集  |  ○ 返回  |  L/R 切顶部栏目");
        return;
    }

    if (!any_modal && in.is_pressed(SCE_CTRL_SELECT)) {
        close_media_modals();
        g_subtab = (g_subtab + 1) % 3;
        g_focus = 0;
        g_scroll = 0;
        return;
    }

    if (g_subtab == 0 || g_subtab == 1) {
        bool is_drama = (g_subtab == 1);
        if (!is_drama && !g_anime_sources_loaded) load_anime_sources_and_initial();
        if (is_drama && !g_drama_sources_loaded) load_drama_sources_and_initial();

        auto& srcs = is_drama ? g_drama_sources : g_anime_sources;
        int& src_idx = is_drama ? g_drama_src_idx : g_anime_src_idx;
        int& cur_page = is_drama ? g_drama_page : g_anime_page;
        bool has_more = is_drama ? g_drama_has_more : g_anime_has_more;
        std::string& cur_kw = is_drama ? g_drama_kw : g_anime_kw;
        auto& list = is_drama ? g_drama_list : g_anime_list;

        bool has_src = !srcs.empty();
        VideoSource cur_src = has_src ? srcs[std::clamp(src_idx, 0, static_cast<int>(srcs.size()) - 1)]
                                      : VideoSource{"", "加载中...", is_drama ? "drama_native" : "maccms", "", false};
        bool show_cats = (!is_drama && cur_src.api_kind == "ext_module" && cur_kw.empty() && !g_cur_cats.empty());
        bool is_kazumi = (!is_drama && cur_src.api_kind == "kazumi");

        // Obsidian control bar (y=98, h=36)
        ui_rect(24, 98, SCREEN_W - 48, 36, C_GLASS);
        ui_border(24, 98, SCREEN_W - 48, 36, C_BORDER, 1.0f);

        std::string src_btn = "源: " + cur_src.name + " [□]";
        ui_button(28, 101, 320, 30, ui_truncate(src_btn, 14, 304), false, true);

        if (show_cats) {
            std::string cname = g_cur_cats[std::clamp(g_cur_cat_idx, 0, static_cast<int>(g_cur_cats.size()) - 1)].name;
            ui_button(356, 101, 190, 30, ui_truncate("分类: " + cname, 13, 174), false);
        } else if (!cur_kw.empty()) {
            ui_text(360, 108, C_GOLD, 13, ui_truncate("搜索: " + cur_kw, 13, 184));
        } else if (is_kazumi) {
            ui_text(360, 108, RGBA8(116, 185, 232, 255), 13, "Kazumi 需按 △ 搜索");
        } else if (has_src) {
            ui_text(360, 108, C_MUTED, 13, "共 " + std::to_string(srcs.size()) + " 个源 · [" + cur_src.badge + "]");
        }

        // Pagination strip (◀ 第P页 ▶)
        ui_button(554, 101, 40, 30, "◀", false);
        ui_text_center(598, 108, 72, C_PEARL, 13, "第" + std::to_string(cur_page) + "页");
        ui_button(674, 101, 40, 30, "▶", false);

        ui_button(746, 101, 92, 30, "△ 搜索", false);
        ui_button(844, 101, 86, 30, cur_kw.empty() ? "刷新" : "重置", false);

        // Draw media list beneath modals so modal dims it cleanly
        int total = static_cast<int>(list.size());
        constexpr int visible = 5;
        if (g_focus < g_scroll) g_scroll = g_focus;
        if (g_focus >= g_scroll + visible) g_scroll = g_focus - visible + 1;
        if (total == 0) {
            std::string empty_hint = is_kazumi
                ? (cur_kw.empty() ? (cur_src.name + " 仅支持搜索 · 按 △ 输入片名，或按 □ 换源")
                                  : "该 Kazumi 源暂无搜索结果 · 可按 □ 切换其他源")
                : (cur_kw.empty() ? "暂无内容 · 可按 □ 切换其他源，或按 △ 搜索"
                                  : "当前源无搜索结果 · 可按 □ 切换其他源");
            ui_text_center(24, 292, SCREEN_W - 48, C_MUTED, 16, empty_hint);
        }
        float y = 142;
        for (int i = g_scroll; i < std::min(total, g_scroll + visible); ++i) {
            const auto& m = list[i];
            bool foc = (i == g_focus);
            ui_card(24, y, SCREEN_W - 48, 66, foc);
            if (!m.cover.empty()) {
                std::string mkey = "m:" + m.kind + ":" + m.source + ":" + m.id;
                vita2d_texture* tex = tex_cache_get(mkey, psv_img_wrap(m.cover, 100, 140));
                if (tex) {
                    float tw = vita2d_texture_get_width(tex);
                    float th = vita2d_texture_get_height(tex);
                    float sc = std::min(44.0f / tw, 56.0f / th);
                    vita2d_draw_texture_scale(tex, 32 + (44.0f - tw * sc) * 0.5f,
                                              y + 5 + (56.0f - th * sc) * 0.5f, sc, sc);
                }
            }
            ui_text(88, y + 12, foc ? C_GOLD : C_PEARL, 17, ui_truncate(m.title, 17, 790));
            std::string s_label = m.source_name.empty() ? m.source : m.source_name;
            ui_text(88, y + 39, C_MUTED, 13, ui_truncate(s_label + (m.subtitle.empty() ? "" : " · " + m.subtitle), 13, 790));
            if (!g_src_picker_open && !g_cat_picker_open && in.hit(24, static_cast<int>(y), SCREEN_W - 48, 66)) {
                ui_consume_touch();
                g_focus = i;
                fetch_media_episodes(m);
                return;
            }
            y += 72;
        }
        ui_text(24, SCREEN_H - 30, C_MUTED, 13,
                "× 选集  |  □ 换源  |  △ 搜索  |  ←/→ 翻页  |  Select 切子页  |  L/R 切栏目");

        if (g_src_picker_open) {
            draw_video_source_picker(in, is_drama);
            return;
        }
        if (g_cat_picker_open) {
            draw_cat_picker(in);
            return;
        }

        // Handle control bar actions
        if ((in.is_pressed(SCE_CTRL_SQUARE) || in.hit(28, 101, 320, 30)) && has_src) {
            ui_consume_touch();
            g_src_picker_focus = std::clamp(src_idx, 0, static_cast<int>(srcs.size()) - 1);
            g_src_picker_scroll = std::max(0, g_src_picker_focus - 3);
            g_src_picker_open = true;
            return;
        }
        if (show_cats && in.hit(356, 101, 190, 30)) {
            ui_consume_touch();
            g_cat_picker_focus = std::clamp(g_cur_cat_idx, 0, static_cast<int>(g_cur_cats.size()) - 1);
            g_cat_picker_scroll = std::max(0, g_cat_picker_focus - 3);
            g_cat_picker_open = true;
            return;
        }
        auto go_page = [&](int np) {
            if (np < 1) return;
            if (is_drama) fetch_drama(cur_kw, np);
            else fetch_anime(cur_kw, np);
        };
        if (in.hit(554, 101, 40, 30)) {
            ui_consume_touch();
            if (cur_page > 1) go_page(cur_page - 1);
            return;
        }
        if (in.hit(674, 101, 40, 30)) {
            ui_consume_touch();
            if (has_more) go_page(cur_page + 1);
            else ui_toast("已是最后一页", C_MUTED, 1.5f);
            return;
        }
        if (in.is_pressed(SCE_CTRL_LEFT) && cur_page > 1) {
            go_page(cur_page - 1);
            return;
        }
        if (in.is_pressed(SCE_CTRL_RIGHT)) {
            if (has_more) { go_page(cur_page + 1); return; }
            if (!is_kazumi && total > 0) ui_toast("已是最后一页", C_MUTED, 1.5f);
        }
        if (in.is_pressed(SCE_CTRL_TRIANGLE) || in.hit(746, 101, 92, 30)) {
            ui_consume_touch();
            std::string q;
            std::string prompt = is_drama ? ("搜索短剧 · " + cur_src.name) : ("搜索影视 · " + cur_src.name);
            if (osk_input(prompt, cur_kw, q, false, 64)) {
                if (is_drama) fetch_drama(q, 1);
                else fetch_anime(q, 1);
            }
            return;
        }
        if (in.hit(844, 101, 86, 30)) {
            ui_consume_touch();
            if (is_drama) fetch_drama("", 1);
            else fetch_anime("", 1);
            return;
        }

        if (in.is_pressed(SCE_CTRL_DOWN) && g_focus + 1 < total) g_focus++;
        if (in.is_pressed(SCE_CTRL_UP) && g_focus > 0) g_focus--;
        g_focus = std::clamp(g_focus, 0, std::max(0, total - 1));
        if (in.is_pressed(SCE_CTRL_CROSS) && g_focus >= 0 && g_focus < total) {
            fetch_media_episodes(list[g_focus]);
            return;
        }
    } else {
        if (!g_music_loaded) fetch_music(0);
        ui_button(SCREEN_W - 386, 62, 114, 34, "本地库", g_music_src == 0, g_music_src == 0);
        ui_button(SCREEN_W - 264, 62, 114, 34, "日推", g_music_src == 1, g_music_src == 1);
        ui_button(SCREEN_W - 142, 62, 118, 34, "△ 搜索", false);
        if (in.hit(SCREEN_W - 386, 62, 114, 34)) { g_focus = 0; g_scroll = 0; fetch_music(0); }
        if (in.hit(SCREEN_W - 264, 62, 114, 34)) { g_focus = 0; g_scroll = 0; fetch_music(1); }
        if (in.is_pressed(SCE_CTRL_TRIANGLE) || in.hit(SCREEN_W - 142, 62, 118, 34)) {
            std::string q;
            if (osk_input("搜索网易云歌曲", "", q, false, 64)) fetch_music(2, q);
        }
        if (in.is_pressed(SCE_CTRL_SQUARE)) g_music_pocket_lock.store(true);
        if (in.is_pressed(SCE_CTRL_START) && g_music_playing.load()) g_music_paused.store(!g_music_paused.load());

        int total = static_cast<int>(g_tracks.size());
        if (in.is_pressed(SCE_CTRL_DOWN) && g_focus + 1 < total) g_focus++;
        if (in.is_pressed(SCE_CTRL_UP) && g_focus > 0) g_focus--;
        g_focus = std::clamp(g_focus, 0, std::max(0, total - 1));
        if (in.is_pressed(SCE_CTRL_CROSS) && g_focus >= 0 && g_focus < total) play_track_index(g_focus);
        auto play_next = [&]() {
            if (g_tracks.empty()) return;
            int base = (g_cur_track_idx >= 0) ? g_cur_track_idx : -1;
            play_track_index((base + 1) % static_cast<int>(g_tracks.size()));
        };
        auto play_prev = [&]() {
            if (g_tracks.empty()) return;
            int base = (g_cur_track_idx >= 0) ? g_cur_track_idx : 0;
            play_track_index((base + static_cast<int>(g_tracks.size()) - 1) % static_cast<int>(g_tracks.size()));
        };
        if (in.is_pressed(SCE_CTRL_RIGHT)) play_next();
        if (in.is_pressed(SCE_CTRL_LEFT)) play_prev();

        // Left Playlist Pane (492px wide)
        ui_card(24, 106, 492, 402, false, RGBA8(15, 19, 28, 225));
        ui_rect(24, 106, 492, 28, RGBA8(22, 27, 40, 235));
        ui_rect(24, 133, 492, 1, C_BORDER);
        std::string src_badge = g_music_src == 0 ? "NAS 本地无损" : (g_music_src == 1 ? "网易云日推" : "搜索结果");
        ui_text(38, 112, C_GOLD, 13, src_badge);
        ui_text(412, 112, C_MUTED, 13, "共 " + std::to_string(total) + " 首");

        constexpr int visible = 6;
        if (g_focus < g_scroll) g_scroll = g_focus;
        if (g_focus >= g_scroll + visible) g_scroll = g_focus - visible + 1;
        float y = 144;
        if (total == 0) {
            ui_text_center(24, 280, 492, C_MUTED, 16, "暂无曲目 · 可切换日推或按 △ 搜索");
        }
        for (int i = g_scroll; i < std::min(total, g_scroll + visible); ++i) {
            bool foc = (i == g_focus);
            bool cur = (i == g_cur_track_idx && g_music_playing.load());
            unsigned int row_fill = cur ? RGBA8(30, 38, 46, 240) : (foc ? C_GLASS_ALT : RGBA8(20, 24, 36, 175));
            ui_rect(34, y, 472, 52, row_fill);
            ui_border(34, y, 472, 52, foc ? C_GOLD : (cur ? C_OK : C_BORDER), foc ? 1.5f : 1.0f);
            if (cur) {
                ui_rect(34, y + 6, 4, 40, g_music_paused.load() ? C_WARN : C_GOLD);
            }
            char idx_buf[16];
            std::snprintf(idx_buf, sizeof(idx_buf), "%02d", i + 1);
            ui_text(48, y + 17, cur ? C_GOLD : C_MUTED, 13, cur ? "♪" : idx_buf);
            ui_text(76, y + 8, cur ? C_GOLD : (foc ? C_PEARL : RGBA8(230, 228, 222, 255)), 16,
                    ui_truncate(g_tracks[i].title, 16, 370));
            ui_text(76, y + 30, C_MUTED, 12, ui_truncate(g_tracks[i].artist.empty() ? "未知艺术家" : g_tracks[i].artist, 12, 370));
            if (cur) {
                ui_text(452, y + 17, g_music_paused.load() ? C_WARN : C_OK, 12,
                        g_music_buffering.load() ? "缓冲" : (g_music_paused.load() ? "暂停" : "播放中"));
            }
            if (in.hit(34, static_cast<int>(y), 472, 52)) {
                g_focus = i;
                play_track_index(i);
            }
            y += 59;
        }

        // Right Obsidian Vinyl Stage Pane (404px wide)
        const float sx = 532, sy = 106, sw = 404, sh = 402;
        ui_card(sx, sy, sw, sh, false, RGBA8(16, 20, 31, 240));
        ui_rect(sx + 1, sy + 1, sw - 2, 2, C_GOLD_DIM);

        std::string nt, na, nc;
        std::vector<LyricLine> lyr;
        {
            std::lock_guard<std::mutex> lk(g_music_mtx);
            nt = g_now_title; na = g_now_artist; nc = g_now_cover; lyr = g_lyrics;
        }

        // Framed 140x140 Album Stage / Obsidian Vinyl Emblem
        const float ax = sx + (sw - 140) * 0.5f, ay = sy + 18;
        ui_rect(ax - 4, ay - 4, 148, 148, RGBA8(8, 10, 15, 255));
        ui_border(ax - 4, ay - 4, 148, 148, C_GOLD_DIM, 1.5f);
        vita2d_texture* tex = nc.empty() ? nullptr : tex_cache_get("a:" + nc, psv_img_wrap(nc, 200, 200));
        if (tex) {
            float tw = vita2d_texture_get_width(tex);
            float th = vita2d_texture_get_height(tex);
            float sc = std::min(140.0f / tw, 140.0f / th);
            vita2d_draw_texture_scale(tex, ax + (140 - tw * sc) * 0.5f, ay + (140 - th * sc) * 0.5f, sc, sc);
        } else {
            ui_rect(ax, ay, 140, 140, RGBA8(24, 28, 40, 255));
            ui_border(ax + 14, ay + 14, 112, 112, RGBA8(212, 180, 131, 60), 1.5f);
            ui_border(ax + 34, ay + 34, 72, 72, RGBA8(212, 180, 131, 80), 1.0f);
            ui_text_center(ax, ay + 48, 140, C_GOLD, 36, "♪");
        }

        // Title & Artist
        ui_text_center(sx + 16, sy + 170, sw - 32, C_PEARL, 19, ui_truncate(nt.empty() ? "选择一首曲目开始聆听" : nt, 19, static_cast<int>(sw - 40)));
        ui_text_center(sx + 16, sy + 196, sw - 32, C_MUTED, 13, ui_truncate(na.empty() ? "NovaNAS 无损音频流" : na, 13, static_cast<int>(sw - 40)));

        // Real-time PCM progress bar
        float pos = g_music_pos_sec.load();
        float dur = g_music_dur_sec.load();
        float ratio = (dur > 0.5f) ? std::max(0.0f, std::min(1.0f, pos / dur)) : 0.0f;
        const float px = sx + 66, py = sy + 228, pw = sw - 132;
        ui_text(sx + 16, sy + 222, C_GOLD, 12, g_music_buffering.load() ? "--:--" : fmt_mmss(pos));
        ui_rect(px, py, pw, 6, RGBA8(255, 255, 255, 26));
        if (ratio > 0.0f) ui_rect(px, py, pw * ratio, 6, C_GOLD);
        ui_rect(px + pw * ratio - 3, py - 3, 6, 12, C_PEARL);
        ui_text(sx + sw - 54, sy + 222, C_MUTED, 12, dur > 0.5f ? fmt_mmss(dur) : (g_music_buffering.load() ? "缓冲" : "--:--"));

        // Time-Synced 3-Line Scrolling Lyrics Stage
        ui_rect(sx + 16, sy + 246, sw - 32, 86, RGBA8(10, 13, 20, 165));
        ui_border(sx + 16, sy + 246, sw - 32, 86, RGBA8(255, 255, 255, 16), 1.0f);
        if (lyr.empty()) {
            ui_text_center(sx + 20, sy + 280, sw - 40, C_MUTED, 13,
                           g_music_playing.load() ? (g_music_buffering.load() ? "正在缓冲音频与歌词..." : "纯音乐 / 暂无时间轴歌词") : "Lyrics · Obsidian Stage");
        } else {
            int active_i = 0;
            for (int i = 0; i < static_cast<int>(lyr.size()); ++i) {
                if (lyr[i].time <= pos + 0.15f) active_i = i;
                else break;
            }
            std::string prev_l = (active_i > 0) ? lyr[active_i - 1].text : "";
            std::string cur_l = lyr[active_i].text;
            std::string next_l = (active_i + 1 < static_cast<int>(lyr.size())) ? lyr[active_i + 1].text : "";
            ui_text_center(sx + 20, sy + 255, sw - 40, RGBA8(141, 150, 168, 175), 13, ui_truncate(prev_l, 13, static_cast<int>(sw - 48)));
            ui_text_center(sx + 20, sy + 279, sw - 40, C_GOLD, 15, ui_truncate(cur_l, 15, static_cast<int>(sw - 48)));
            ui_text_center(sx + 20, sy + 305, sw - 40, RGBA8(141, 150, 168, 175), 13, ui_truncate(next_l, 13, static_cast<int>(sw - 48)));
        }

        // Clickable Transport Controls
        const float by = sy + 346;
        ui_button(sx + 18, by, 86, 40, "⏮ 上首", false);
        ui_button(sx + 112, by, 108, 40, (g_music_playing.load() && !g_music_paused.load()) ? "❚❚ 暂停" : "▶ 播放",
                  g_music_playing.load(), g_music_playing.load());
        ui_button(sx + 228, by, 86, 40, "⏭ 下首", false);
        ui_button(sx + 322, by, 64, 40, "熄屏", false);
        if (in.hit(static_cast<int>(sx + 18), static_cast<int>(by), 86, 40)) play_prev();
        if (in.hit(static_cast<int>(sx + 112), static_cast<int>(by), 108, 40)) {
            if (g_music_playing.load()) g_music_paused.store(!g_music_paused.load());
            else if (!g_tracks.empty()) play_track_index(std::max(0, g_focus));
        }
        if (in.hit(static_cast<int>(sx + 228), static_cast<int>(by), 86, 40)) play_next();
        if (in.hit(static_cast<int>(sx + 322), static_cast<int>(by), 64, 40)) g_music_pocket_lock.store(true);

        ui_text(24, SCREEN_H - 28, C_MUTED, 12, "× 播放  |  Start 暂停  |  ←/→ 切歌  |  □ 熄屏锁  |  Select 切子页  |  L/R 切顶部栏目");
    }
}
