#pragma once
#include <cstdint>
#include <string>
#include <vector>
#include <vita2d.h>

// Screen dimensions
constexpr int SCREEN_W = 960;
constexpr int SCREEN_H = 544;

// Obsidian Smoked Glass + Warm Champagne Palette (ABGR for vita2d RGBA8)
#define COL_RGBA(r, g, b, a) RGBA8(r, g, b, a)
constexpr unsigned int C_BG_VOID    = RGBA8(11, 13, 19, 255);     // #0b0d13
constexpr unsigned int C_GLASS      = RGBA8(20, 24, 36, 232);     // #141824
constexpr unsigned int C_GLASS_ALT  = RGBA8(28, 33, 48, 240);     // #1c2130
constexpr unsigned int C_GLASS_SOFT = RGBA8(16, 20, 30, 210);
constexpr unsigned int C_BORDER     = RGBA8(255, 255, 255, 28);
constexpr unsigned int C_GOLD       = RGBA8(212, 180, 131, 255);  // #d4b483
constexpr unsigned int C_GOLD_DIM   = RGBA8(212, 180, 131, 90);
constexpr unsigned int C_GOLD_BG    = RGBA8(212, 180, 131, 36);
constexpr unsigned int C_PEARL      = RGBA8(245, 242, 235, 255);  // #f5f2eb
constexpr unsigned int C_MUTED      = RGBA8(141, 150, 168, 255);  // #8d96a8
constexpr unsigned int C_OK         = RGBA8(82, 196, 140, 255);   // #52c48c
constexpr unsigned int C_ERR        = RGBA8(224, 108, 117, 255);  // #e06c75
constexpr unsigned int C_WARN       = RGBA8(230, 180, 90, 255);

struct InputState {
    uint32_t held = 0;
    uint32_t prev = 0;
    uint32_t pressed = 0;
    float lx = 0.0f, ly = 0.0f;  // -1..1
    float rx = 0.0f, ry = 0.0f;
    bool touch_down = false;
    bool touch_tap = false;
    bool touch_release = false;
    bool is_tap = false;
    bool swipe_left = false;
    bool swipe_right = false;
    int tx = 0, ty = 0;
    int touch_release_x = 0, touch_release_y = 0;

    bool is_pressed(uint32_t btn) const { return (pressed & btn) != 0; }
    bool is_held(uint32_t btn) const { return (held & btn) != 0; }
    bool hit(int x, int y, int w, int h) const {
        return touch_tap && tx >= x && tx < x + w && ty >= y && ty < y + h;
    }
};

void ui_init();
void ui_shutdown();
InputState ui_poll_input();
void ui_consume_touch();

vita2d_font* ui_font();

void ui_rect(float x, float y, float w, float h, unsigned int color);
void ui_card(float x, float y, float w, float h, bool focused = false, unsigned int fill = C_GLASS);
void ui_border(float x, float y, float w, float h, unsigned int color, float t = 2.0f);
void ui_button(float x, float y, float w, float h, const std::string& label, bool focused, bool accent = false);
void ui_text(float x, float y, unsigned int color, int size, const std::string& text);
void ui_text_center(float x, float y, float w, unsigned int color, int size, const std::string& text);
int ui_text_width(int size, const std::string& text);
std::string ui_truncate(const std::string& text, int size, int max_w);
std::vector<std::string> ui_wrap_utf8(const std::string& text, int size, int max_w);

void ui_toast(const std::string& msg, unsigned int color = C_GOLD, float sec = 2.5f);
void ui_draw_toast();
void ui_draw_topbar(int active_tab, const std::string& status_tag, bool wan_mode, int pending_2fa);
void ui_draw_progress_overlay(const std::string& title, const std::string& detail, float ratio);
void ui_draw_night_dim(bool enabled);

// Main-thread safe bounded LRU texture cache (max 12 textures in VRAM/RAM).
// Worker threads download JPEG bytes via /api/psv/img; main thread uploads to vita2d_texture.
vita2d_texture* tex_cache_get(const std::string& key, const std::string& psv_img_path);
void tex_cache_clear();
void tex_cache_clear_failed();

// Defer texture destruction until outside any vita2d_start_drawing() scene.
void ui_defer_free_texture(vita2d_texture* tex);
void ui_flush_deferred_frees();
