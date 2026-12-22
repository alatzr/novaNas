#include "ui.hpp"
#include "font_cache.hpp"
#include "net.hpp"

#include <algorithm>
#include <cmath>
#include <deque>
#include <list>
#include <mutex>
#include <psp2/common_dialog.h>
#include <psp2/ctrl.h>
#include <psp2/kernel/processmgr.h>
#include <psp2/touch.h>
#include <unordered_map>
#include <unordered_set>

static vita2d_font* g_font = nullptr;
static uint32_t g_prev_btn = 0;
static bool g_prev_touch = false;
static bool g_ignore_touch_until_up = false;
static int g_touch_start_x = 0, g_touch_start_y = 0;
static int g_touch_last_x = 0, g_touch_last_y = 0;
static int g_touch_moved_max = 0;
static uint64_t g_repeat_timer[4] = {0, 0, 0, 0};  // up/down/left/right

static std::string g_toast_msg;
static unsigned int g_toast_col = C_GOLD;
static uint64_t g_toast_until = 0;

// ---- Deferred texture free queue (flushed strictly outside GXM drawing scenes) ----
static std::mutex g_free_mtx;
static std::vector<vita2d_texture*> g_deferred_frees;

// ---- Bounded LRU Texture Cache (cap = 12) ----
struct TexEntry {
    std::string key;
    vita2d_texture* tex = nullptr;
};
static constexpr size_t kMaxCachedTextures = 12;
static std::list<TexEntry> g_tex_lru;
static std::unordered_map<std::string, std::list<TexEntry>::iterator> g_tex_map;
static std::unordered_set<std::string> g_tex_inflight;
static std::unordered_set<std::string> g_tex_failed;
static std::mutex g_tex_mtx;

void ui_init() {
    vita2d_init_advanced(4 * 1024 * 1024);
    vita2d_set_clear_color(C_BG_VOID);
    SceCommonDialogConfigParam cparam{};
    sceCommonDialogConfigParamInit(&cparam);
    sceCommonDialogSetConfigParam(&cparam);
    font_cache_init("app0:assets/font.ttf");
    sceCtrlSetSamplingMode(SCE_CTRL_MODE_ANALOG_WIDE);
    sceTouchSetSamplingState(SCE_TOUCH_PORT_FRONT, SCE_TOUCH_SAMPLING_STATE_START);
}

void ui_shutdown() {
    ui_flush_deferred_frees();
    tex_cache_clear();
    font_cache_shutdown();
    vita2d_fini();
}

vita2d_font* ui_font() {
    return g_font;
}

static float norm_stick(unsigned char v) {
    float f = (static_cast<int>(v) - 128) / 128.0f;
    if (std::fabs(f) < 0.22f) return 0.0f;
    return std::max(-1.0f, std::min(1.0f, f));
}

void ui_consume_touch() {
    g_ignore_touch_until_up = true;
}

InputState ui_poll_input() {
    InputState in;
    SceCtrlData pad{};
    sceCtrlPeekBufferPositive(0, &pad, 1);
    in.held = pad.buttons;
    in.prev = g_prev_btn;
    in.pressed = pad.buttons & ~g_prev_btn;
    g_prev_btn = pad.buttons;

    // Auto-repeat for D-pad navigation
    uint64_t now = sceKernelGetProcessTimeWide();
    constexpr uint32_t kDirs[4] = {SCE_CTRL_UP, SCE_CTRL_DOWN, SCE_CTRL_LEFT, SCE_CTRL_RIGHT};
    for (int i = 0; i < 4; ++i) {
        if (in.pressed & kDirs[i]) {
            g_repeat_timer[i] = now + 360000ULL;
        } else if (in.held & kDirs[i]) {
            if (now >= g_repeat_timer[i]) {
                in.pressed |= kDirs[i];
                g_repeat_timer[i] = now + 95000ULL;
            }
        }
    }

    in.lx = norm_stick(pad.lx);
    in.ly = norm_stick(pad.ly);
    in.rx = norm_stick(pad.rx);
    in.ry = norm_stick(pad.ry);

    SceTouchData td{};
    sceTouchPeek(SCE_TOUCH_PORT_FRONT, &td, 1);
    if (td.reportNum > 0) {
        if (g_ignore_touch_until_up) {
            g_prev_touch = true;
            return in;
        }
        int cur_x = td.report[0].x / 2;
        int cur_y = td.report[0].y / 2;
        in.touch_down = true;
        in.tx = cur_x;
        in.ty = cur_y;
        if (!g_prev_touch) {
            in.touch_tap = true;
            g_touch_start_x = cur_x;
            g_touch_start_y = cur_y;
            g_touch_last_x = cur_x;
            g_touch_last_y = cur_y;
            g_touch_moved_max = 0;
        } else {
            g_touch_last_x = cur_x;
            g_touch_last_y = cur_y;
            int md = std::max(std::abs(cur_x - g_touch_start_x), std::abs(cur_y - g_touch_start_y));
            if (md > g_touch_moved_max) g_touch_moved_max = md;
        }
        g_prev_touch = true;
    } else if (g_prev_touch) {
        if (!g_ignore_touch_until_up) {
            in.touch_release = true;
            in.touch_release_x = g_touch_last_x;
            in.touch_release_y = g_touch_last_y;
            int dx = g_touch_last_x - g_touch_start_x;
            int dy = g_touch_last_y - g_touch_start_y;
            if (dx <= -65 && std::abs(dx) > std::abs(dy) * 1.2f) {
                in.swipe_left = true;
            } else if (dx >= 65 && std::abs(dx) > std::abs(dy) * 1.2f) {
                in.swipe_right = true;
            } else if (g_touch_moved_max < 35) {
                in.is_tap = true;
            }
        }
        g_ignore_touch_until_up = false;
        g_prev_touch = false;
    }
    return in;
}

void ui_rect(float x, float y, float w, float h, unsigned int color) {
    vita2d_draw_rectangle(x, y, w, h, color);
}

void ui_border(float x, float y, float w, float h, unsigned int color, float t) {
    vita2d_draw_rectangle(x, y, w, t, color);
    vita2d_draw_rectangle(x, y + h - t, w, t, color);
    vita2d_draw_rectangle(x, y, t, h, color);
    vita2d_draw_rectangle(x + w - t, y, t, h, color);
}

void ui_card(float x, float y, float w, float h, bool focused, unsigned int fill) {
    vita2d_draw_rectangle(x, y, w, h, focused ? C_GLASS_ALT : fill);
    ui_border(x, y, w, h, focused ? C_GOLD : C_BORDER, focused ? 2.0f : 1.0f);
    if (focused) {
        vita2d_draw_rectangle(x + 2, y + 2, w - 4, 2, C_GOLD_DIM);
    }
}

void ui_button(float x, float y, float w, float h, const std::string& label, bool focused, bool accent) {
    unsigned int fill = accent ? (focused ? RGBA8(212, 180, 131, 220) : RGBA8(212, 180, 131, 120))
                               : (focused ? C_GOLD_BG : C_GLASS);
    unsigned int border = (focused || accent) ? C_GOLD : C_BORDER;
    unsigned int tcol = accent ? C_BG_VOID : (focused ? C_GOLD : C_PEARL);
    vita2d_draw_rectangle(x, y, w, h, fill);
    ui_border(x, y, w, h, border, focused ? 2.0f : 1.0f);
    ui_text_center(x, y + (h - 17) * 0.5f, w, tcol, 17, label);
}

void ui_text(float x, float y, unsigned int color, int size, const std::string& text) {
    if (text.empty()) return;
    font_cache_draw_text(x, y, color, size, text);
}

int ui_text_width(int size, const std::string& text) {
    if (text.empty()) return 0;
    return font_cache_text_width(size, text);
}

void ui_text_center(float x, float y, float w, unsigned int color, int size, const std::string& text) {
    int tw = ui_text_width(size, text);
    ui_text(x + (w - tw) * 0.5f, y, color, size, text);
}

static size_t next_utf8_len(const std::string& s, size_t i) {
    unsigned char c = static_cast<unsigned char>(s[i]);
    if (c < 0x80) return 1;
    if ((c & 0xE0) == 0xC0) return std::min<size_t>(2, s.size() - i);
    if ((c & 0xF0) == 0xE0) return std::min<size_t>(3, s.size() - i);
    if ((c & 0xF8) == 0xF0) return std::min<size_t>(4, s.size() - i);
    return 1;
}

std::string ui_truncate(const std::string& text, int size, int max_w) {
    if (ui_text_width(size, text) <= max_w) return text;
    std::string out;
    size_t i = 0;
    while (i < text.size()) {
        size_t len = next_utf8_len(text, i);
        std::string cand = out + text.substr(i, len);
        if (ui_text_width(size, cand + "..") > max_w) break;
        out = std::move(cand);
        i += len;
    }
    return out + "..";
}

std::vector<std::string> ui_wrap_utf8(const std::string& text, int size, int max_w) {
    std::vector<std::string> lines;
    std::string cur;
    size_t i = 0;
    while (i < text.size()) {
        if (text[i] == '\n') {
            lines.push_back(cur);
            cur.clear();
            i++;
            continue;
        }
        size_t len = next_utf8_len(text, i);
        std::string ch = text.substr(i, len);
        if (!cur.empty() && ui_text_width(size, cur + ch) > max_w) {
            lines.push_back(cur);
            cur = ch;
        } else {
            cur += ch;
        }
        i += len;
    }
    if (!cur.empty() || lines.empty()) lines.push_back(cur);
    return lines;
}

void ui_toast(const std::string& msg, unsigned int color, float sec) {
    g_toast_msg = msg;
    g_toast_col = color;
    g_toast_until = sceKernelGetProcessTimeWide() + static_cast<uint64_t>(sec * 1000000.0f);
}

void ui_draw_toast() {
    if (g_toast_msg.empty()) return;
    if (sceKernelGetProcessTimeWide() > g_toast_until) {
        g_toast_msg.clear();
        return;
    }
    int tw = ui_text_width(16, g_toast_msg);
    float w = std::min(static_cast<float>(SCREEN_W - 40), static_cast<float>(tw + 36));
    float x = (SCREEN_W - w) * 0.5f;
    float y = SCREEN_H - 52;
    ui_rect(x, y, w, 34, RGBA8(16, 20, 30, 240));
    ui_border(x, y, w, 34, g_toast_col, 1.5f);
    ui_text_center(x, y + 8, w, g_toast_col, 16, ui_truncate(g_toast_msg, 16, static_cast<int>(w - 16)));
}

void ui_draw_topbar(int active_tab, const std::string& status_tag, bool wan_mode, int pending_2fa) {
    ui_rect(0, 0, SCREEN_W, 50, RGBA8(13, 16, 24, 245));
    ui_rect(0, 49, SCREEN_W, 1, C_BORDER);
    ui_text(18, 13, C_GOLD, 21, "NovaVita");
    ui_text(122, 16, C_MUTED, 14, "[L]");

    const char* tabs[5] = {"阅读", "游戏", "影音", "桌搭", "设置"};
    float tx = 148;
    for (int i = 0; i < 5; ++i) {
        bool act = (i == active_tab);
        if (act) {
            ui_rect(tx, 8, 92, 34, C_GOLD_BG);
            ui_rect(tx, 46, 92, 3, C_GOLD);
        }
        ui_text_center(tx, 14, 92, act ? C_GOLD : C_MUTED, 18, tabs[i]);
        tx += 98;
    }
    ui_text(638, 16, C_MUTED, 14, "[R]");

    if (pending_2fa > 0) {
        ui_rect(670, 11, 86, 28, RGBA8(224, 108, 117, 190));
        ui_text_center(670, 15, 86, C_PEARL, 14, "2FA 待确认");
    }

    unsigned int badge = wan_mode ? C_WARN : C_OK;
    ui_rect(766, 13, 180, 24, C_GLASS);
    ui_border(766, 13, 180, 24, badge, 1.0f);
    std::string label = (wan_mode ? "WAN · " : "LAN · ") + status_tag;
    ui_text_center(766, 16, 180, badge, 13, ui_truncate(label, 13, 170));
}

void ui_draw_progress_overlay(const std::string& title, const std::string& detail, float ratio) {
    ui_rect(0, 0, SCREEN_W, SCREEN_H, RGBA8(5, 7, 12, 195));
    float pw = 520, ph = 152;
    float px = (SCREEN_W - pw) * 0.5f;
    float py = (SCREEN_H - ph) * 0.5f;
    ui_card(px, py, pw, ph, true);
    ui_text_center(px, py + 22, pw, C_PEARL, 20, title);
    ui_text_center(px, py + 58, pw, C_MUTED, 15, ui_truncate(detail, 15, static_cast<int>(pw - 32)));
    float bx = px + 36, by = py + 96, bw = pw - 72, bh = 16;
    ui_rect(bx, by, bw, bh, RGBA8(255, 255, 255, 22));
    float r = std::max(0.0f, std::min(1.0f, ratio));
    if (r > 0.0f) ui_rect(bx, by, bw * r, bh, C_GOLD);
    ui_border(bx, by, bw, bh, C_GOLD_DIM, 1.0f);
}

void ui_draw_night_dim(bool enabled) {
    if (enabled) {
        ui_rect(0, 0, SCREEN_W, SCREEN_H, RGBA8(10, 6, 2, 145));
    }
}

vita2d_texture* tex_cache_get(const std::string& key, const std::string& psv_img_path) {
    if (key.empty() || psv_img_path.empty()) return nullptr;
    {
        std::lock_guard<std::mutex> lk(g_tex_mtx);
        auto it = g_tex_map.find(key);
        if (it != g_tex_map.end()) {
            // Move to front (MRU)
            g_tex_lru.splice(g_tex_lru.begin(), g_tex_lru, it->second);
            return it->second->tex;
        }
        if (g_tex_inflight.count(key) || g_tex_failed.count(key)) return nullptr;
        g_tex_inflight.insert(key);
    }

    async_run([key, psv_img_path]() {
        HttpResponse r = http_get(psv_img_path, 15);
        if (!r.ok() || r.body.size() < 64) {
            std::lock_guard<std::mutex> lk(g_tex_mtx);
            g_tex_inflight.erase(key);
            g_tex_failed.insert(key);
            return;
        }
        std::string bytes = std::move(r.body);
        async_run_on_main([key, bytes = std::move(bytes)]() {
            vita2d_texture* tex = vita2d_load_JPEG_buffer(bytes.data(), bytes.size());
            std::lock_guard<std::mutex> lk(g_tex_mtx);
            g_tex_inflight.erase(key);
            if (!tex) {
                g_tex_failed.insert(key);
                return;
            }
            if (g_tex_map.count(key)) {
                ui_defer_free_texture(tex);
                return;
            }
            while (g_tex_lru.size() >= kMaxCachedTextures) {
                auto& back = g_tex_lru.back();
                g_tex_map.erase(back.key);
                if (back.tex) {
                    ui_defer_free_texture(back.tex);
                }
                g_tex_lru.pop_back();
            }
            g_tex_lru.push_front({key, tex});
            g_tex_map[key] = g_tex_lru.begin();
        });
    });
    return nullptr;
}

void ui_defer_free_texture(vita2d_texture* tex) {
    if (!tex) return;
    std::lock_guard<std::mutex> lk(g_free_mtx);
    g_deferred_frees.push_back(tex);
}

void ui_flush_deferred_frees() {
    std::vector<vita2d_texture*> pending;
    {
        std::lock_guard<std::mutex> lk(g_free_mtx);
        if (g_deferred_frees.empty()) return;
        pending.swap(g_deferred_frees);
    }
    vita2d_wait_rendering_done();
    for (vita2d_texture* t : pending) {
        if (t) vita2d_free_texture(t);
    }
}

void tex_cache_clear() {
    std::lock_guard<std::mutex> lk(g_tex_mtx);
    for (auto& e : g_tex_lru) {
        if (e.tex) ui_defer_free_texture(e.tex);
    }
    g_tex_lru.clear();
    g_tex_map.clear();
    g_tex_inflight.clear();
    g_tex_failed.clear();
}

void tex_cache_clear_failed() {
    std::lock_guard<std::mutex> lk(g_tex_mtx);
    g_tex_failed.clear();
}
