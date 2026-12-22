#include "mod_games.hpp"
#include "config.hpp"
#include "net.hpp"

#include <algorithm>
#include <atomic>
#include <cstdio>
#include <cstring>
#include <ctime>
#include <mutex>
#include <psp2/appmgr.h>
#include <psp2/ctrl.h>
#include <psp2/io/dirent.h>
#include <psp2/io/fcntl.h>
#include <psp2/io/stat.h>
#include <string>
#include <vector>

#include "cJSON.h"
#include "miniz.h"

namespace {

struct GameEntry {
    std::string id;
    std::string save_id;
    std::string name;
    std::string platform;  // GBA / FC / SFC / PS1
    std::string filename;
    std::string local_rom_path;
    std::string local_save_path;
    long long rom_size = 0;
    bool rom_installed = false;
    bool has_local_save = false;
    long long local_save_mtime = 0;
    long long local_save_size = 0;
    bool has_cloud_save = false;
    long long cloud_save_mtime = 0;
    long long cloud_save_size = 0;
    std::string cloud_version;
};

struct BackupItem {
    std::string name;
    long long size = 0;
    long long mtime = 0;
};

static int g_subtab = 0;  // 0=ROM库, 1=TV↔PSV云存档, 2=PSV全机备份
static int g_focus = 0;
static int g_scroll = 0;
static int g_plat_filter = 0;
static const char* kPlats[5] = {"ALL", "GBA", "FC", "SFC", "PS1"};

static std::vector<GameEntry> g_games;
static std::vector<GameEntry> g_sync_rows;
static std::vector<BackupItem> g_backups;
static bool g_loaded = false;
static std::string g_status = "";

// Blocking modal ONLY for short sync/zip backup operations
static std::atomic<bool> g_busy{false};
static std::mutex g_prog_mtx;
static std::string g_prog_title;
static std::string g_prog_detail;
static float g_prog_ratio = 0.0f;

// Non-blocking background ROM downloader (cancelable!)
static std::atomic<bool> g_dl_active{false};
static std::atomic<bool> g_dl_cancel{false};
static std::atomic<long long> g_dl_done{0};
static std::atomic<long long> g_dl_total{0};
static std::mutex g_dl_mtx;
static std::string g_dl_name;
static std::string g_dl_id;

static void set_prog(const std::string& title, const std::string& detail, float r) {
    std::lock_guard<std::mutex> lk(g_prog_mtx);
    g_prog_title = title;
    g_prog_detail = detail;
    g_prog_ratio = r;
}

static std::string json_str(cJSON* o, const char* k, const char* d = "") {
    cJSON* it = cJSON_GetObjectItem(o, k);
    return (cJSON_IsString(it) && it->valuestring) ? it->valuestring : d;
}

static long long json_ll(cJSON* o, const char* k, long long d = 0) {
    cJSON* it = cJSON_GetObjectItem(o, k);
    return cJSON_IsNumber(it) ? static_cast<long long>(it->valuedouble) : d;
}

static std::string stem_no_ext(const std::string& name) {
    size_t dot = name.rfind('.');
    return dot == std::string::npos ? name : name.substr(0, dot);
}

static std::string map_platform_dir(const std::string& plat) {
    std::string p = plat;
    std::transform(p.begin(), p.end(), p.begin(), ::toupper);
    if (p.find("GBA") != std::string::npos) return "GBA";
    if (p.find("SFC") != std::string::npos || p.find("SNES") != std::string::npos) return "SFC";
    if (p.find("FC") != std::string::npos || p.find("NES") != std::string::npos) return "FC";
    if (p.find("PSP") != std::string::npos) return "PSP";
    if (p.find("PS") != std::string::npos) return "PS1";
    return "OTHER";
}

static std::string core_for_platform(const std::string& plat) {
    if (plat == "GBA") return "mgba";            // Built-in HLE GBA BIOS (gpsp requires gba_bios.bin & hangs!)
    if (plat == "FC") return "fceumm";
    if (plat == "SFC") return "snes9x2005_plus"; // Full speed on Vita 2000, zero external BIOS
    if (plat == "PS1") return "pcsx_rearmed";    // Built-in HLE PS1 BIOS
    return "";
}

static bool is_supported_platform(const std::string& plat) {
    return plat == "GBA" || plat == "FC" || plat == "SFC" || plat == "PS1";
}

static std::string find_local_sram(const std::string& rom_stem, const std::string& plat) {
    std::vector<std::string> dirs;
    if (plat == "GBA") {
        dirs.push_back("ux0:data/EMU4VITAPLUS/mGBA/savefiles");
        dirs.push_back("ux0:data/EMU4VITAPLUS/gpSP/savefiles");
        dirs.push_back("ux0:data/EMU4VITA/gpSP/savefiles");
    } else if (plat == "FC") {
        dirs.push_back("ux0:data/EMU4VITAPLUS/FCEUmm/savefiles");
    } else if (plat == "SFC") {
        dirs.push_back("ux0:data/EMU4VITAPLUS/Snes9x 2005 Plus/savefiles");
        dirs.push_back("ux0:data/EMU4VITAPLUS/Snes9x/savefiles");
    } else if (plat == "PS1") {
        dirs.push_back("ux0:data/EMU4VITAPLUS/PCSXReARMed/savefiles");
        dirs.push_back("ux0:data/EMU4VITAPLUS/PCSX-ReARMed/savefiles");
    }
    dirs.push_back("ux0:data/retroarch/saves");
    for (const auto& d : dirs) {
        for (const char* ext : {".srm", ".sav"}) {
            std::string cand = d + "/" + rom_stem + ext;
            if (file_exists(cand)) return cand;
        }
    }
    return "";
}

static std::string default_sram_target(const std::string& rom_stem, const std::string& plat) {
    if (plat == "GBA") return "ux0:data/EMU4VITAPLUS/mGBA/savefiles/" + rom_stem + ".srm";
    if (plat == "FC") return "ux0:data/EMU4VITAPLUS/FCEUmm/savefiles/" + rom_stem + ".srm";
    if (plat == "SFC") return "ux0:data/EMU4VITAPLUS/Snes9x 2005 Plus/savefiles/" + rom_stem + ".srm";
    if (plat == "PS1") return "ux0:data/EMU4VITAPLUS/PCSXReARMed/savefiles/" + rom_stem + ".srm";
    return "ux0:data/EMU4VITAPLUS/savefiles/" + rom_stem + ".srm";
}

static std::string fmt_size(long long b) {
    if (b <= 0) return "--";
    char buf[32];
    if (b < 1024) std::snprintf(buf, sizeof(buf), "%lldB", b);
    else if (b < 1024 * 1024) std::snprintf(buf, sizeof(buf), "%.1fKB", b / 1024.0);
    else std::snprintf(buf, sizeof(buf), "%.1fMB", b / (1024.0 * 1024.0));
    return buf;
}

static std::string fmt_time(long long epoch) {
    if (epoch <= 0) return "--";
    time_t t = static_cast<time_t>(epoch);
    struct tm lt_buf{};
    struct tm* lt = localtime_r(&t, &lt_buf);
    if (!lt) return "--";
    char buf[32];
    std::snprintf(buf, sizeof(buf), "%02d-%02d %02d:%02d", lt->tm_mon + 1, lt->tm_mday, lt->tm_hour, lt->tm_min);
    return buf;
}

static bool has_unsafe_path_segment(const std::string& p);

static std::string to_lower_ascii(std::string s) {
    for (char& ch : s) {
        if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch - 'A' + 'a');
    }
    return s;
}

static std::string lower_ext(const std::string& name) {
    size_t dot = name.rfind('.');
    if (dot == std::string::npos) return "";
    return to_lower_ascii(name.substr(dot));
}

static bool is_zip_path(const std::string& p) {
    return lower_ext(p) == ".zip";
}

static bool is_rom_ext(const std::string& ext) {
    static const char* kExts[] = {
        ".gba", ".nes", ".fc", ".fds", ".sfc", ".smc", ".fig", ".swc",
        ".chd", ".cue", ".bin", ".iso", ".pbp",
    };
    for (const char* e : kExts) {
        if (ext == e) return true;
    }
    return false;
}

static std::string find_cached_extracted_rom(const GameEntry& g) {
    std::string dir = "ux0:ROM/" + g.platform;
    std::string stem = stem_no_ext(g.filename);
    static const char* kExts[] = {
        ".gba", ".nes", ".fc", ".fds", ".sfc", ".smc", ".fig", ".swc",
        ".chd", ".cue", ".bin", ".iso", ".pbp",
    };
    for (const char* ext : kExts) {
        std::string cand = dir + "/" + stem + ext;
        if (file_exists(cand)) return cand;
    }
    // Multi-file PS1 cue/bin extracted inside ux0:ROM/<plat>/<stem>/
    std::string sub = dir + "/" + stem;
    SceUID dfd = sceIoDopen(sub.c_str());
    if (dfd >= 0) {
        SceIoDirent ent{};
        std::string cue_found;
        while (sceIoDread(dfd, &ent) > 0) {
            std::string nm = ent.d_name;
            if (nm == "." || nm == ".." || SCE_S_ISDIR(ent.d_stat.st_mode)) continue;
            if (lower_ext(nm) == ".cue") {
                cue_found = sub + "/" + nm;
                break;
            }
        }
        sceIoDclose(dfd);
        if (!cue_found.empty()) return cue_found;
    }
    return "";
}

static bool extract_zip_rom_for_launch(const GameEntry& g, std::string& out_rom_path, std::string& out_err) {
    mz_zip_archive zip{};
    std::memset(&zip, 0, sizeof(zip));
    if (!mz_zip_reader_init_file(&zip, g.local_rom_path.c_str(), 0)) {
        out_err = "打开 ZIP 压缩包失败";
        return false;
    }
    mz_uint total = mz_zip_reader_get_num_files(&zip);
    int cue_idx = -1;
    int rom_idx = -1;
    int fallback_idx = -1;
    std::string cue_name;
    std::string rom_ext;
    std::string fallback_ext;

    for (mz_uint i = 0; i < total; ++i) {
        mz_zip_archive_file_stat st{};
        if (!mz_zip_reader_file_stat(&zip, i, &st) || st.m_is_directory) continue;
        std::string fn = st.m_filename;
        if (fn.rfind("__MACOSX/", 0) == 0 || has_unsafe_path_segment(fn)) continue;
        std::string ext = lower_ext(fn);
        if (ext == ".cue" && cue_idx < 0) {
            cue_idx = static_cast<int>(i);
            cue_name = fn;
        } else if (is_rom_ext(ext) && rom_idx < 0) {
            rom_idx = static_cast<int>(i);
            rom_ext = ext;
        } else if (fallback_idx < 0 && ext != ".txt" && ext != ".nfo" && ext != ".url" &&
                   ext != ".jpg" && ext != ".png" && ext != ".xml") {
            fallback_idx = static_cast<int>(i);
            fallback_ext = ext;
        }
    }

    std::string dir = "ux0:ROM/" + g.platform;
    std::string stem = stem_no_ext(g.filename);
    bool ok = false;

    if (cue_idx >= 0) {
        std::string sub = dir + "/" + stem;
        ensure_dir_recursive(sub);
        bool all_ok = true;
        for (mz_uint i = 0; i < total; ++i) {
            mz_zip_archive_file_stat st{};
            if (!mz_zip_reader_file_stat(&zip, i, &st) || st.m_is_directory) continue;
            std::string fn = st.m_filename;
            if (fn.rfind("__MACOSX/", 0) == 0 || has_unsafe_path_segment(fn)) continue;
            std::string dst = sub + "/" + fn;
            size_t sl = dst.rfind('/');
            if (sl != std::string::npos) ensure_dir_recursive(dst.substr(0, sl));
            std::string tmp = dst + ".nvtmp";
            sceIoRemove(tmp.c_str());
            if (!mz_zip_reader_extract_to_file(&zip, i, tmp.c_str(), 0)) {
                sceIoRemove(tmp.c_str());
                all_ok = false;
                break;
            }
            sceIoRemove(dst.c_str());
            sceIoRename(tmp.c_str(), dst.c_str());
        }
        if (all_ok) {
            out_rom_path = sub + "/" + cue_name;
            ok = true;
        } else {
            out_err = "解压多文件镜像失败";
        }
    } else {
        int pick = (rom_idx >= 0) ? rom_idx : fallback_idx;
        std::string pick_ext = (rom_idx >= 0) ? rom_ext : fallback_ext;
        if (pick < 0) {
            out_err = "压缩包内未找到可用 ROM";
        } else {
            ensure_dir_recursive(dir);
            std::string dst = dir + "/" + stem + pick_ext;
            std::string tmp = dst + ".nvtmp";
            sceIoRemove(tmp.c_str());
            if (mz_zip_reader_extract_to_file(&zip, static_cast<mz_uint>(pick), tmp.c_str(), 0)) {
                sceIoRemove(dst.c_str());
                sceIoRename(tmp.c_str(), dst.c_str());
                out_rom_path = dst;
                ok = true;
            } else {
                sceIoRemove(tmp.c_str());
                out_err = "解压 ROM 到存储卡失败";
            }
        }
    }

    mz_zip_reader_end(&zip);
    return ok;
}

static void launch_rom_uri(const std::string& core, const std::string& rom_path) {
    std::string uri = "psgm:play?titleid=EMU4VPLUS&core=" + core + "&rom=" + url_encode(rom_path);
    int rc = sceAppMgrLaunchAppByUri(0xFFFFF, uri.c_str());
    if (rc < 0) {
        char buf[64];
        std::snprintf(buf, sizeof(buf), "启动失败 0x%08X (请确认已装 Emu4Vita++)", static_cast<unsigned>(rc));
        ui_toast(buf, C_ERR, 3.5f);
    }
}

static void launch_rom_emu4vitaplus(const GameEntry& g) {
    if (!g.rom_installed) {
        ui_toast("请先下载 ROM", C_WARN);
        return;
    }
    std::string core = core_for_platform(g.platform);
    if (core.empty()) {
        ui_toast("暂不支持直启该平台: " + g.platform, C_WARN);
        return;
    }
    if (!is_zip_path(g.local_rom_path)) {
        launch_rom_uri(core, g.local_rom_path);
        return;
    }
    std::string cached = find_cached_extracted_rom(g);
    if (!cached.empty()) {
        launch_rom_uri(core, cached);
        return;
    }
    if (g_busy.load()) return;
    g_busy.store(true);
    set_prog("正在解压 ROM", g.name, 0.35f);
    async_run([g, core]() {
        std::string extracted;
        std::string err;
        bool ok = extract_zip_rom_for_launch(g, extracted, err);
        async_run_on_main([ok, core, extracted, err]() {
            g_busy.store(false);
            if (ok && !extracted.empty()) {
                launch_rom_uri(core, extracted);
            } else {
                ui_toast(err.empty() ? "解压 ROM 失败" : err, C_ERR, 3.5f);
            }
        });
    });
}

static void refresh_games_and_backups() {
    g_loaded = true;
    g_status = "正在拉取游戏库与备份...";
    async_run([]() {
        HttpResponse r = http_get("/api/games/list", 18);
        std::vector<GameEntry> games;
        if (r.ok()) {
            cJSON* root = cJSON_Parse(r.body.c_str());
            if (root) {
                cJSON* arr = cJSON_GetObjectItem(root, "games");
                if (cJSON_IsArray(arr)) {
                    int n = cJSON_GetArraySize(arr);
                    for (int i = 0; i < n; ++i) {
                        cJSON* it = cJSON_GetArrayItem(arr, i);
                        GameEntry ge;
                        ge.id = json_str(it, "id");
                        ge.save_id = json_str(it, "save_id");
                        if (ge.save_id.empty()) ge.save_id = ge.id;
                        ge.name = json_str(it, "name", json_str(it, "title", "ROM").c_str());
                        ge.rom_size = json_ll(it, "size", 0);
                        std::string p = json_str(it, "path");
                        size_t sl = p.rfind('/');
                        ge.filename = (sl == std::string::npos) ? p : p.substr(sl + 1);
                        ge.platform = map_platform_dir(json_str(it, "platform", json_str(it, "core").c_str()));
                        if (!is_supported_platform(ge.platform)) continue;
                        ge.local_rom_path = "ux0:ROM/" + ge.platform + "/" + ge.filename;
                        ge.rom_installed = file_exists(ge.local_rom_path);
                        std::string st = stem_no_ext(ge.filename);
                        ge.local_save_path = find_local_sram(st, ge.platform);
                        if (!ge.local_save_path.empty()) {
                            ge.has_local_save = true;
                            ge.local_save_mtime = file_mtime(ge.local_save_path);
                            ge.local_save_size = file_size_bytes(ge.local_save_path);
                        }
                        if (!ge.id.empty()) games.push_back(std::move(ge));
                    }
                }
                cJSON_Delete(root);
            }
        }
        HttpResponse br = http_get("/api/psv/backups/list", 12);
        std::vector<BackupItem> bks;
        if (br.ok()) {
            cJSON* root = cJSON_Parse(br.body.c_str());
            if (root) {
                cJSON* arr = cJSON_GetObjectItem(root, "backups");
                if (cJSON_IsArray(arr)) {
                    int n = cJSON_GetArraySize(arr);
                    for (int i = 0; i < n; ++i) {
                        cJSON* it = cJSON_GetArrayItem(arr, i);
                        BackupItem bi;
                        bi.name = json_str(it, "name");
                        bi.size = json_ll(it, "size", 0);
                        bi.mtime = json_ll(it, "mtime", 0);
                        if (!bi.name.empty()) bks.push_back(std::move(bi));
                    }
                }
                cJSON_Delete(root);
            }
        }
        async_run_on_main([games = std::move(games), bks = std::move(bks)]() mutable {
            g_games = std::move(games);
            g_backups = std::move(bks);
            g_sync_rows.clear();
            for (const auto& g : g_games) {
                if (g.rom_installed || g.has_local_save) g_sync_rows.push_back(g);
            }
            int max_idx = 0;
            if (g_subtab == 0) max_idx = static_cast<int>(g_games.size()) - 1;
            else if (g_subtab == 1) max_idx = static_cast<int>(g_sync_rows.size()) - 1;
            else max_idx = static_cast<int>(g_backups.size()) - 1;
            g_focus = std::clamp(g_focus, 0, std::max(0, max_idx));
            g_scroll = std::min(g_scroll, g_focus);
            g_status = "ROM " + std::to_string(g_games.size()) + " · 已装 " + std::to_string(g_sync_rows.size());
        });
    });
}

static void check_cloud_sram_for_row(size_t row_idx) {
    if (row_idx >= g_sync_rows.size()) return;
    std::string gid = g_sync_rows[row_idx].id;
    std::string save_id = g_sync_rows[row_idx].save_id;
    async_run([gid, save_id]() {
        std::string bat_id = save_id + "-battery";
        HttpResponse r = http_get("/api/games/saves?id=" + url_encode(bat_id), 10);
        if (!r.ok()) return;
        cJSON* root = cJSON_Parse(r.body.c_str());
        if (!root) return;
        bool exists = false;
        long long sz = 0, mt = 0;
        std::string ver = "0";
        cJSON* arr = cJSON_GetObjectItem(root, "saves");
        if (cJSON_IsArray(arr)) {
            int n = cJSON_GetArraySize(arr);
            for (int i = 0; i < n; ++i) {
                cJSON* it = cJSON_GetArrayItem(arr, i);
                if (json_str(it, "slot") == "1" && cJSON_IsTrue(cJSON_GetObjectItem(it, "exists"))) {
                    exists = true;
                    sz = json_ll(it, "size", 0);
                    mt = json_ll(it, "mtime", 0);
                    ver = json_str(it, "version", "0");
                    break;
                }
            }
        }
        cJSON_Delete(root);
        async_run_on_main([gid, exists, sz, mt, ver]() {
            for (auto& row : g_sync_rows) {
                if (row.id == gid) {
                    row.has_cloud_save = exists;
                    row.cloud_save_size = sz;
                    row.cloud_save_mtime = mt;
                    row.cloud_version = ver;
                    break;
                }
            }
        });
    });
}

static void start_bg_rom_download(const GameEntry& g) {
    if (g_dl_active.load()) {
        ui_toast("已有 ROM 正在后台下载，可按 ○ 取消", C_WARN);
        return;
    }
    g_dl_cancel.store(false);
    g_dl_done.store(0);
    g_dl_total.store(g.rom_size);
    {
        std::lock_guard<std::mutex> lk(g_dl_mtx);
        g_dl_name = g.name;
        g_dl_id = g.id;
    }
    g_dl_active.store(true);
    ui_toast("已加入后台下载 (可自由切换栏目)", C_GOLD, 2.5f);

    async_run([g]() {
        std::string err;
        bool ok = http_download_file(
            "/api/games/rom/?id=" + url_encode(g.id),
            g.local_rom_path,
            [](long long done, long long total) {
                g_dl_done.store(done);
                if (total > 0) g_dl_total.store(total);
            },
            &err,
            900,
            &g_dl_cancel);
        async_run_on_main([ok, err, g]() {
            bool was_cancel = g_dl_cancel.load();
            g_dl_active.store(false);
            g_dl_cancel.store(false);
            if (ok) {
                ui_toast("下载完成: " + g.name + " (按 × 启动)", C_OK, 3.5f);
                refresh_games_and_backups();
            } else if (was_cancel || err == "已取消下载") {
                ui_toast("已取消下载: " + g.name, C_WARN, 2.5f);
            } else {
                ui_toast("下载失败: " + err, C_ERR, 3.5f);
            }
        });
    });
}

static void sync_sram_action(size_t row_idx, int mode) {
    if (g_busy.load() || row_idx >= g_sync_rows.size()) return;
    GameEntry g = g_sync_rows[row_idx];
    if (mode == 2) {
        if (g.has_local_save && (!g.has_cloud_save || g.local_save_mtime >= g.cloud_save_mtime)) mode = 0;
        else if (g.has_cloud_save) mode = 1;
        else { ui_toast("本地和云端均无存档", C_MUTED); return; }
    }
    g_busy.store(true);
    std::string bat_id = g.save_id + "-battery";
    if (mode == 0) {
        if (!g.has_local_save) { g_busy.store(false); ui_toast("未找到本地 SRAM 存档", C_ERR); return; }
        set_prog("上传云存档", g.name, 0.3f);
        std::string gid = g.id;
        async_run([g, bat_id, gid]() {
            HttpResponse r = http_post_raw_file("/api/games/save?id=" + url_encode(bat_id) + "&slot=1", g.local_save_path);
            async_run_on_main([r, gid]() {
                g_busy.store(false);
                if (r.ok()) {
                    ui_toast("存档已同步到 TV/NAS 云端", C_OK);
                    for (size_t i = 0; i < g_sync_rows.size(); ++i) {
                        if (g_sync_rows[i].id == gid) { check_cloud_sram_for_row(i); break; }
                    }
                } else {
                    ui_toast("上传失败 HTTP " + std::to_string(r.status), C_ERR);
                }
            });
        });
    } else {
        if (!g.has_cloud_save) { g_busy.store(false); ui_toast("云端暂无电池存档", C_ERR); return; }
        std::string dst = g.local_save_path.empty() ? default_sram_target(stem_no_ext(g.filename), g.platform) : g.local_save_path;
        set_prog("下载云存档", g.name, 0.3f);
        async_run([dst, bat_id]() {
            std::string err;
            bool ok = http_download_file("/api/games/save?id=" + url_encode(bat_id) + "&slot=1", dst, nullptr, &err, 30);
            async_run_on_main([ok, err, dst]() {
                g_busy.store(false);
                if (ok) {
                    ui_toast("已写入 " + dst, C_OK, 3.0f);
                    refresh_games_and_backups();
                } else {
                    ui_toast("下载失败: " + err, C_ERR);
                }
            });
        });
    }
}

static bool zip_dir_recursive(mz_zip_archive* zip, const std::string& abs_dir, const std::string& arc_prefix, int& count) {
    SceUID dfd = sceIoDopen(abs_dir.c_str());
    if (dfd < 0) return true;
    SceIoDirent ent{};
    bool ok = true;
    while (sceIoDread(dfd, &ent) > 0) {
        std::string nm = ent.d_name;
        if (nm == "." || nm == "..") continue;
        std::string full = abs_dir + "/" + nm;
        std::string arc = arc_prefix + "/" + nm;
        if (SCE_S_ISDIR(ent.d_stat.st_mode)) {
            if (!zip_dir_recursive(zip, full, arc, count)) ok = false;
        } else {
            SceOff sz = ent.d_stat.st_size;
            if (sz >= 0 && sz <= 16 * 1024 * 1024) {
                std::vector<unsigned char> buf(static_cast<size_t>(sz));
                SceUID fd = sceIoOpen(full.c_str(), SCE_O_RDONLY, 0);
                if (fd >= 0) {
                    int rd = (sz > 0) ? sceIoRead(fd, buf.data(), static_cast<SceSize>(sz)) : 0;
                    sceIoClose(fd);
                    if (rd != static_cast<int>(sz)) {
                        ok = false;
                        continue;
                    }
                    if (!mz_zip_writer_add_mem(zip, arc.c_str(), buf.data(), buf.size(), MZ_BEST_SPEED)) {
                        ok = false;
                        continue;
                    }
                    count++;
                }
            }
        }
    }
    sceIoDclose(dfd);
    return ok;
}

static void backup_all_psv_saves() {
    if (g_busy.load()) return;
    g_busy.store(true);
    set_prog("正在打包 PSV 全机存档", "扫描 ux0:user/00/savedata ...", 0.1f);
    async_run([]() {
        ensure_dir_recursive(kDataDir);
        std::string tmp_zip = std::string(kDataDir) + "/tmp_backup.zip";
        sceIoRemove(tmp_zip.c_str());
        mz_zip_archive zip{};
        std::memset(&zip, 0, sizeof(zip));
        if (!mz_zip_writer_init_file(&zip, tmp_zip.c_str(), 0)) {
            async_run_on_main([]() { g_busy.store(false); ui_toast("创建备份 ZIP 失败", C_ERR); });
            return;
        }
        int cnt = 0;
        bool ok1 = zip_dir_recursive(&zip, "ux0:user/00/savedata", "psv_savedata", cnt);
        set_prog("正在打包 PSP 存档", "扫描 ux0:pspemu/PSP/SAVEDATA ...", 0.45f);
        bool ok2 = zip_dir_recursive(&zip, "ux0:pspemu/PSP/SAVEDATA", "psp_savedata", cnt);
        bool fin_ok = mz_zip_writer_finalize_archive(&zip);
        mz_zip_writer_end(&zip);
        if (!fin_ok || cnt == 0) {
            sceIoRemove(tmp_zip.c_str());
            async_run_on_main([cnt]() {
                g_busy.store(false);
                ui_toast(cnt == 0 ? "未发现可备份存档" : "打包 ZIP 失败", C_ERR);
            });
            return;
        }

        time_t now = std::time(nullptr);
        struct tm lt_buf{};
        struct tm* lt = localtime_r(&now, &lt_buf);
        char name_buf[64];
        std::snprintf(name_buf, sizeof(name_buf), "psv_saves_%04d%02d%02d_%02d%02d.zip",
                      lt ? lt->tm_year + 1900 : 2026, lt ? lt->tm_mon + 1 : 1,
                      lt ? lt->tm_mday : 1, lt ? lt->tm_hour : 0, lt ? lt->tm_min : 0);
        set_prog("正在上传备份到 NovaNAS", std::string(name_buf) + " (" + std::to_string(cnt) + " 文件)", 0.65f);
        HttpResponse r = http_post_raw_file("/api/psv/backups/upload?name=" + url_encode(name_buf), tmp_zip,
            [name_buf](long long sent, long long tot) {
                float p = 0.65f + (tot > 0 ? 0.35f * (static_cast<float>(sent) / tot) : 0.0f);
                set_prog("正在上传备份到 NovaNAS", std::string(name_buf) + " " + fmt_size(sent), p);
            });
        sceIoRemove(tmp_zip.c_str());
        bool partial = !(ok1 && ok2);
        async_run_on_main([r, cnt, partial]() {
            g_busy.store(false);
            if (r.ok()) {
                ui_toast((partial ? "已备份(部分文件跳过) " : "全机存档已备份 ") + std::to_string(cnt) + " 文件",
                         partial ? C_WARN : C_OK, 3.0f);
                refresh_games_and_backups();
            } else {
                ui_toast("上传备份失败 HTTP " + std::to_string(r.status), C_ERR);
            }
        });
    });
}

static bool has_unsafe_path_segment(const std::string& p) {
    if (p.empty() || p[0] == '/' || p.find('\\') != std::string::npos) return true;
    size_t pos = 0;
    while (pos <= p.size()) {
        size_t sl = p.find('/', pos);
        std::string seg = (sl == std::string::npos) ? p.substr(pos) : p.substr(pos, sl - pos);
        if (seg == "..") return true;
        if (sl == std::string::npos) break;
        pos = sl + 1;
    }
    return false;
}

static void restore_psv_backup(const BackupItem& bi) {
    if (g_busy.load()) return;
    g_busy.store(true);
    set_prog("下载存档快照", bi.name, 0.1f);
    async_run([bi]() {
        std::string tmp_zip = std::string(kDataDir) + "/tmp_restore.zip";
        std::string err;
        bool ok = http_download_file("/api/psv/backups/download?name=" + url_encode(bi.name), tmp_zip,
            [bi](long long d, long long t) {
                float r = t > 0 ? 0.5f * (static_cast<float>(d) / t) : 0.25f;
                set_prog("下载存档快照", bi.name + " " + fmt_size(d), r);
            }, &err, 300);
        if (!ok) {
            async_run_on_main([err]() { g_busy.store(false); ui_toast("下载失败: " + err, C_ERR); });
            return;
        }
        mz_zip_archive zip{};
        std::memset(&zip, 0, sizeof(zip));
        if (!mz_zip_reader_init_file(&zip, tmp_zip.c_str(), 0)) {
            sceIoRemove(tmp_zip.c_str());
            async_run_on_main([]() { g_busy.store(false); ui_toast("ZIP 解压初始化失败", C_ERR); });
            return;
        }
        int total = static_cast<int>(mz_zip_reader_get_num_files(&zip));
        int restored = 0;
        int failed = 0;
        for (int i = 0; i < total; ++i) {
            mz_zip_archive_file_stat st{};
            if (!mz_zip_reader_file_stat(&zip, i, &st) || st.m_is_directory) continue;
            if (st.m_uncomp_size > 16 * 1024 * 1024) { failed++; continue; }
            std::string arc = st.m_filename;
            std::string rel;
            std::string base;
            if (arc.rfind("psv_savedata/", 0) == 0) { base = "ux0:user/00/savedata/"; rel = arc.substr(13); }
            else if (arc.rfind("psp_savedata/", 0) == 0) { base = "ux0:pspemu/PSP/SAVEDATA/"; rel = arc.substr(13); }
            else continue;
            if (has_unsafe_path_segment(rel)) { failed++; continue; }
            std::string dst = base + rel;
            size_t sl = dst.rfind('/');
            if (sl != std::string::npos) ensure_dir_recursive(dst.substr(0, sl));
            size_t sz = 0;
            void* mem = mz_zip_reader_extract_to_heap(&zip, i, &sz, 0);
            if (mem) {
                std::string tmp_dst = dst + ".nvtmp";
                SceUID fd = sceIoOpen(tmp_dst.c_str(), SCE_O_WRONLY | SCE_O_CREAT | SCE_O_TRUNC, 0777);
                if (fd >= 0) {
                    int wr = (sz > 0) ? sceIoWrite(fd, mem, static_cast<SceSize>(sz)) : 0;
                    sceIoClose(fd);
                    if (wr == static_cast<int>(sz)) {
                        sceIoRemove(dst.c_str());
                        sceIoRename(tmp_dst.c_str(), dst.c_str());
                        restored++;
                    } else {
                        sceIoRemove(tmp_dst.c_str());
                        failed++;
                    }
                } else {
                    failed++;
                }
                mz_free(mem);
            } else {
                failed++;
            }
            if (i % 10 == 0) set_prog("正在恢复存档", std::to_string(i) + "/" + std::to_string(total), 0.5f + 0.5f * i / std::max(1, total));
        }
        mz_zip_reader_end(&zip);
        sceIoRemove(tmp_zip.c_str());
        async_run_on_main([restored, failed]() {
            g_busy.store(false);
            ui_toast("恢复完成 " + std::to_string(restored) + " 文件" +
                     (failed ? (" (跳过 " + std::to_string(failed) + ")") : ""),
                     failed ? C_WARN : C_OK, 3.5f);
        });
    });
}

}  // namespace

void mod_games_init() {
    refresh_games_and_backups();
}

bool mod_games_wants_lr() {
    return false;
}

static constexpr float kDlBarW = 420.0f;
static constexpr float kDlBarH = 28.0f;
static constexpr float kDlBarX = SCREEN_W - kDlBarW - 18.0f;
static constexpr float kDlBarY = SCREEN_H - kDlBarH - 2.0f;

bool mod_games_handle_dl_bar_touch(const InputState& in) {
    if (!g_dl_active.load() || g_busy.load()) return false;
    if (in.hit(static_cast<int>(kDlBarX + kDlBarW - 64), static_cast<int>(kDlBarY + 2), 60, 24)) {
        g_dl_cancel.store(true);
        ui_consume_touch();
        return true;
    }
    if (in.hit(static_cast<int>(kDlBarX), static_cast<int>(kDlBarY), static_cast<int>(kDlBarW), static_cast<int>(kDlBarH))) {
        ui_consume_touch();
        return true;
    }
    return false;
}

void mod_games_draw_dl_bar(const InputState& in) {
    (void)in;
    if (!g_dl_active.load() || g_busy.load()) return;
    std::string nm;
    {
        std::lock_guard<std::mutex> lk(g_dl_mtx);
        nm = g_dl_name;
    }
    long long done = g_dl_done.load();
    long long total = g_dl_total.load();
    float ratio = (total > 0) ? std::min(1.0f, static_cast<float>(done) / total) : 0.0f;
    char pct[24];
    std::snprintf(pct, sizeof(pct), "%d%%", static_cast<int>(ratio * 100.0f));

    ui_rect(kDlBarX, kDlBarY, kDlBarW, kDlBarH, RGBA8(16, 20, 30, 246));
    ui_border(kDlBarX, kDlBarY, kDlBarW, kDlBarH, C_GOLD, 1.5f);
    if (ratio > 0.0f) {
        ui_rect(kDlBarX + 2, kDlBarY + kDlBarH - 4, (kDlBarW - 4) * ratio, 2, C_GOLD);
    }
    std::string txt = "↓ " + ui_truncate(nm, 12, 195) + " " + pct + " (" + fmt_size(done) + "/" + fmt_size(total) + ")";
    ui_text(kDlBarX + 8, kDlBarY + 6, C_PEARL, 12, txt);
    ui_button(kDlBarX + kDlBarW - 64, kDlBarY + 2, 60, 24, "取消", false, false);
}

void mod_games_update_draw(const InputState& in) {
    if (!g_loaded) refresh_games_and_backups();

    const char* stabs[3] = {"ROM 下载库", "TV↔PSV 云存档", "PSV 全机备份"};
    for (int i = 0; i < 3; ++i) {
        ui_button(24 + i * 196, 62, 184, 34, stabs[i], g_subtab == i, g_subtab == i);
        if (in.hit(24 + i * 196, 62, 184, 34)) { g_subtab = i; g_focus = 0; g_scroll = 0; }
    }
    ui_text(630, 70, C_MUTED, 14, ui_truncate(g_status, 14, 180));

    if (!g_busy.load()) {
        if (in.is_pressed(SCE_CTRL_SELECT)) { g_subtab = (g_subtab + 1) % 3; g_focus = 0; g_scroll = 0; }
        if (in.is_pressed(SCE_CTRL_TRIANGLE) && g_subtab != 2) refresh_games_and_backups();
        if (in.is_pressed(SCE_CTRL_CIRCLE) && g_dl_active.load()) {
            g_dl_cancel.store(true);
            ui_toast("正在取消下载...", C_WARN);
        }
    }

    if (g_subtab == 0) {
        ui_button(SCREEN_W - 142, 62, 118, 34, std::string("平台: ") + kPlats[g_plat_filter], false);
        if (!g_busy.load() && (in.is_pressed(SCE_CTRL_SQUARE) || in.hit(SCREEN_W - 142, 62, 118, 34))) {
            g_plat_filter = (g_plat_filter + 1) % 5;
            g_focus = 0; g_scroll = 0;
        }
        std::vector<const GameEntry*> filtered;
        for (const auto& g : g_games) {
            if (g_plat_filter == 0 || g.platform == kPlats[g_plat_filter]) filtered.push_back(&g);
        }
        int total = static_cast<int>(filtered.size());
        if (!g_busy.load()) {
            if (in.is_pressed(SCE_CTRL_DOWN) && g_focus + 1 < total) g_focus++;
            if (in.is_pressed(SCE_CTRL_UP) && g_focus > 0) g_focus--;
            g_focus = std::clamp(g_focus, 0, std::max(0, total - 1));
            if (in.is_pressed(SCE_CTRL_CROSS) && g_focus >= 0 && g_focus < total) {
                const auto& sel = *filtered[g_focus];
                if (sel.rom_installed) launch_rom_emu4vitaplus(sel);
                else start_bg_rom_download(sel);
            }
            if (in.is_pressed(SCE_CTRL_START) && g_focus >= 0 && g_focus < total) {
                start_bg_rom_download(*filtered[g_focus]);
            }
        }
        constexpr int visible = 7;
        if (g_focus < g_scroll) g_scroll = g_focus;
        if (g_focus >= g_scroll + visible) g_scroll = g_focus - visible + 1;
        float y = 108;
        std::string cur_dl_id;
        if (g_dl_active.load()) {
            std::lock_guard<std::mutex> lk(g_dl_mtx);
            cur_dl_id = g_dl_id;
        }
        for (int i = g_scroll; i < std::min(total, g_scroll + visible); ++i) {
            const auto& g = *filtered[i];
            bool foc = (i == g_focus);
            bool is_dling = (g.id == cur_dl_id);
            ui_card(24, y, SCREEN_W - 48, 50, foc);
            ui_text(40, y + 14, foc ? C_GOLD : C_PEARL, 17, ui_truncate("[" + g.platform + "] " + g.name, 17, 560));
            ui_text(620, y + 16, C_MUTED, 14, fmt_size(g.rom_size));
            if (is_dling) {
                long long tot = g_dl_total.load();
                int pct = tot > 0 ? static_cast<int>(100.0f * g_dl_done.load() / tot) : 0;
                ui_text(740, y + 16, C_WARN, 14, "下载中 " + std::to_string(pct) + "% (○取消)");
            } else if (g.rom_installed) {
                ui_text(740, y + 16, C_OK, 14, "已安装 · × 直接启动");
            } else {
                ui_text(740, y + 16, C_GOLD, 14, "× 后台下载");
            }
            if (in.hit(24, static_cast<int>(y), SCREEN_W - 48, 50) && !g_busy.load()) {
                g_focus = i;
                if (g.rom_installed) launch_rom_emu4vitaplus(g);
                else start_bg_rom_download(g);
            }
            y += 58;
        }
        ui_text(24, SCREEN_H - 30, C_MUTED, 13, "× 启动/后台下载  |  ○ 取消下载  |  □ 筛选  |  Select 切子页  |  L/R 切顶部栏目");
    } else if (g_subtab == 1) {
        int total = static_cast<int>(g_sync_rows.size());
        if (total == 0) {
            ui_text_center(0, 260, SCREEN_W, C_MUTED, 18, "未检测到与 NAS 匹配的本地 ROM 或 Emu4Vita++ 存档");
        } else {
            if (!g_busy.load()) {
                if (in.is_pressed(SCE_CTRL_DOWN) && g_focus + 1 < total) g_focus++;
                if (in.is_pressed(SCE_CTRL_UP) && g_focus > 0) g_focus--;
                if (in.is_pressed(SCE_CTRL_START)) check_cloud_sram_for_row(g_focus);
                if (in.is_pressed(SCE_CTRL_CROSS)) sync_sram_action(g_focus, 2);
                if (in.is_pressed(SCE_CTRL_SQUARE)) sync_sram_action(g_focus, 0);
            }
            constexpr int visible = 6;
            if (g_focus < g_scroll) g_scroll = g_focus;
            if (g_focus >= g_scroll + visible) g_scroll = g_focus - visible + 1;
            float y = 110;
            for (int i = g_scroll; i < std::min(total, g_scroll + visible); ++i) {
                const auto& r = g_sync_rows[i];
                bool foc = (i == g_focus);
                ui_card(24, y, SCREEN_W - 48, 60, foc);
                ui_text(40, y + 10, foc ? C_GOLD : C_PEARL, 17, ui_truncate("[" + r.platform + "] " + r.name, 17, 500));
                std::string loc = r.has_local_save ? ("本地 " + fmt_time(r.local_save_mtime) + " (" + fmt_size(r.local_save_size) + ")") : "本地 无存档";
                std::string cld = r.has_cloud_save ? ("云端 " + fmt_time(r.cloud_save_mtime) + " (" + fmt_size(r.cloud_save_size) + ")") : "云端 未查询(按Start)";
                ui_text(40, y + 34, C_MUTED, 13, loc + "   |   " + cld);
                if (in.hit(24, static_cast<int>(y), SCREEN_W - 48, 60) && !g_busy.load()) {
                    g_focus = i;
                    if (!r.has_cloud_save) check_cloud_sram_for_row(i);
                    else sync_sram_action(i, 2);
                }
                y += 66;
            }
        }
        ui_text(24, SCREEN_H - 30, C_MUTED, 13, "Start 查询云端  |  × 智能双向同步  |  □ 强制上传  |  Select 切子页  |  L/R 切顶部栏目");
    } else {
        ui_button(24, 110, 320, 44, "△ 一键备份全部 PSV+PSP 存档到 NAS", g_focus == -1, true);
        if (!g_busy.load() && (in.is_pressed(SCE_CTRL_TRIANGLE) || in.hit(24, 110, 320, 44))) {
            backup_all_psv_saves();
        }
        int total = static_cast<int>(g_backups.size());
        if (!g_busy.load()) {
            if (in.is_pressed(SCE_CTRL_DOWN) && g_focus + 1 < total) g_focus++;
            if (in.is_pressed(SCE_CTRL_UP) && g_focus > 0) g_focus--;
            g_focus = std::clamp(g_focus, 0, std::max(0, total - 1));
            if (in.is_pressed(SCE_CTRL_CROSS) && g_focus >= 0 && g_focus < total) restore_psv_backup(g_backups[g_focus]);
        }
        constexpr int visible = 6;
        if (g_focus < g_scroll) g_scroll = g_focus;
        if (g_focus >= g_scroll + visible) g_scroll = g_focus - visible + 1;
        float y = 168;
        if (total == 0) {
            ui_text(28, 220, C_MUTED, 17, "NAS Backups/PSV/ 暂无备份，按 △ 立即创建完整快照");
        }
        for (int i = g_scroll; i < std::min(total, g_scroll + visible); ++i) {
            bool foc = (i == g_focus);
            ui_card(24, y, SCREEN_W - 48, 48, foc);
            ui_text(40, y + 14, foc ? C_GOLD : C_PEARL, 16, ui_truncate(g_backups[i].name, 16, 580));
            ui_text(640, y + 15, C_MUTED, 14, fmt_size(g_backups[i].size) + " · " + fmt_time(g_backups[i].mtime));
            if (in.hit(24, static_cast<int>(y), SCREEN_W - 48, 48) && !g_busy.load()) {
                g_focus = i;
                restore_psv_backup(g_backups[i]);
            }
            y += 55;
        }
        ui_text(24, SCREEN_H - 30, C_MUTED, 13, "△ 新建全机快照备份  |  × 恢复选中快照  |  Select 切子页  |  L/R 切顶部栏目");
    }

    if (g_busy.load()) {
        std::string t, d;
        float r = 0.0f;
        {
            std::lock_guard<std::mutex> lk(g_prog_mtx);
            t = g_prog_title; d = g_prog_detail; r = g_prog_ratio;
        }
        ui_draw_progress_overlay(t, d, r);
    }
}
