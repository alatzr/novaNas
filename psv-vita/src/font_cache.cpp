#include "font_cache.hpp"

#include <algorithm>
#include <cstdint>
#include <cstring>
#include <ft2build.h>
#include FT_FREETYPE_H
#include <psp2/gxm.h>
#include <unordered_map>
#include <vita2d.h>

namespace {

constexpr int kAtlasW = 2048;
constexpr int kAtlasH = 2048;

struct GlyphKey {
    uint32_t cp;
    uint16_t size;
    bool operator==(const GlyphKey& o) const { return cp == o.cp && size == o.size; }
};

struct GlyphKeyHash {
    size_t operator()(const GlyphKey& k) const {
        return (static_cast<size_t>(k.cp) * 2654435761u) ^ (static_cast<size_t>(k.size) << 16);
    }
};

struct GlyphInfo {
    int u = 0;
    int v = 0;
    int w = 0;
    int h = 0;
    int left = 0;
    int top = 0;
    int advance_x = 0;
};

static FT_Library g_ft = nullptr;
static FT_Face g_face = nullptr;
static int g_cur_px = 0;

static vita2d_texture* g_atlas = nullptr;
static unsigned int g_atlas_stride = 0;
static int g_pack_x = 1;
static int g_pack_y = 1;
static int g_shelf_h = 0;
static bool g_atlas_full = false;
static std::unordered_map<GlyphKey, GlyphInfo, GlyphKeyHash> g_cache;

static uint32_t next_utf8_cp(const char*& p, const char* end) {
    unsigned char c = static_cast<unsigned char>(*p++);
    if (c < 0x80) return c;
    auto is_cont = [](unsigned char b) { return (b & 0xC0) == 0x80; };
    if ((c & 0xE0) == 0xC0 && p < end && is_cont(static_cast<unsigned char>(p[0]))) {
        uint32_t cp = ((c & 0x1F) << 6) | (static_cast<unsigned char>(*p++) & 0x3F);
        return cp;
    }
    if ((c & 0xF0) == 0xE0 && p + 1 < end &&
        is_cont(static_cast<unsigned char>(p[0])) && is_cont(static_cast<unsigned char>(p[1]))) {
        uint32_t cp = ((c & 0x0F) << 12) |
                      ((static_cast<unsigned char>(p[0]) & 0x3F) << 6) |
                      (static_cast<unsigned char>(p[1]) & 0x3F);
        p += 2;
        return cp;
    }
    if ((c & 0xF8) == 0xF0 && p + 2 < end &&
        is_cont(static_cast<unsigned char>(p[0])) &&
        is_cont(static_cast<unsigned char>(p[1])) &&
        is_cont(static_cast<unsigned char>(p[2]))) {
        uint32_t cp = ((c & 0x07) << 18) |
                      ((static_cast<unsigned char>(p[0]) & 0x3F) << 12) |
                      ((static_cast<unsigned char>(p[1]) & 0x3F) << 6) |
                      (static_cast<unsigned char>(p[2]) & 0x3F);
        p += 3;
        return cp;
    }
    return '?';
}

static void reset_atlas() {
    if (!g_atlas) return;
    vita2d_wait_rendering_done();
    uint8_t* dst = static_cast<uint8_t*>(vita2d_texture_get_datap(g_atlas));
    if (dst) {
        std::memset(dst, 0, static_cast<size_t>(g_atlas_stride) * kAtlasH);
    }
    g_cache.clear();
    g_pack_x = 1;
    g_pack_y = 1;
    g_shelf_h = 0;
    g_atlas_full = false;
}

static const GlyphInfo* get_or_load_glyph(uint32_t cp, int size) {
    if (!g_face || !g_atlas) return nullptr;
    if (size < 8) size = 8;
    if (size > 96) size = 96;
    GlyphKey key{cp, static_cast<uint16_t>(size)};
    auto it = g_cache.find(key);
    if (it != g_cache.end()) return &it->second;

    if (g_atlas_full) return nullptr;

    if (g_cur_px != size) {
        FT_Set_Pixel_Sizes(g_face, 0, static_cast<FT_UInt>(size));
        g_cur_px = size;
    }

    if (FT_Load_Char(g_face, cp, FT_LOAD_RENDER) != 0) {
        return nullptr;
    }
    FT_GlyphSlot slot = g_face->glyph;
    int bw = static_cast<int>(slot->bitmap.width);
    int bh = static_cast<int>(slot->bitmap.rows);

    GlyphInfo info;
    info.left = slot->bitmap_left;
    info.top = slot->bitmap_top;
    info.advance_x = static_cast<int>(slot->advance.x >> 6);
    info.w = bw;
    info.h = bh;

    if (bw > 0 && bh > 0 && slot->bitmap.buffer != nullptr &&
        slot->bitmap.pixel_mode == FT_PIXEL_MODE_GRAY && slot->bitmap.pitch >= 0 &&
        bw < kAtlasW - 2 && bh < kAtlasH - 2) {
        if (g_pack_x + bw + 1 >= kAtlasW) {
            g_pack_x = 1;
            g_pack_y += g_shelf_h + 1;
            g_shelf_h = 0;
        }
        if (g_pack_y + bh + 1 >= kAtlasH) {
            g_atlas_full = true;
            return nullptr;
        }
        uint8_t* dst_base = static_cast<uint8_t*>(vita2d_texture_get_datap(g_atlas));
        for (int row = 0; row < bh; ++row) {
            uint8_t* dst = dst_base + (g_pack_y + row) * g_atlas_stride + g_pack_x;
            const uint8_t* src = slot->bitmap.buffer + row * slot->bitmap.pitch;
            std::memcpy(dst, src, static_cast<size_t>(bw));
        }
        info.u = g_pack_x;
        info.v = g_pack_y;
        g_pack_x += bw + 1;
        if (bh > g_shelf_h) g_shelf_h = bh;
    } else {
        info.w = 0;
        info.h = 0;
    }

    auto [ins, _] = g_cache.emplace(key, info);
    return &ins->second;
}

}  // namespace

bool font_cache_init(const char* font_path) {
    if (FT_Init_FreeType(&g_ft) != 0) return false;
    if (FT_New_Face(g_ft, font_path, 0, &g_face) != 0) {
        FT_Done_FreeType(g_ft);
        g_ft = nullptr;
        return false;
    }
    FT_Select_Charmap(g_face, FT_ENCODING_UNICODE);
    g_cur_px = 0;

    g_atlas = vita2d_create_empty_texture_format(kAtlasW, kAtlasH, SCE_GXM_TEXTURE_FORMAT_U8_R111);
    if (!g_atlas) {
        FT_Done_Face(g_face);
        FT_Done_FreeType(g_ft);
        g_face = nullptr;
        g_ft = nullptr;
        return false;
    }
    g_atlas_stride = vita2d_texture_get_stride(g_atlas);
    vita2d_texture_set_filters(g_atlas, SCE_GXM_TEXTURE_FILTER_LINEAR, SCE_GXM_TEXTURE_FILTER_LINEAR);
    reset_atlas();
    return true;
}

void font_cache_shutdown() {
    if (g_atlas) {
        vita2d_wait_rendering_done();
        vita2d_free_texture(g_atlas);
        g_atlas = nullptr;
    }
    g_cache.clear();
    if (g_face) {
        FT_Done_Face(g_face);
        g_face = nullptr;
    }
    if (g_ft) {
        FT_Done_FreeType(g_ft);
        g_ft = nullptr;
    }
}

void font_cache_begin_frame() {
    if (g_atlas_full) {
        reset_atlas();
    }
}

int font_cache_text_width(int size, const std::string& utf8) {
    if (!g_face || utf8.empty()) return 0;
    const char* p = utf8.data();
    const char* end = p + utf8.size();
    int width = 0;
    while (p < end) {
        uint32_t cp = next_utf8_cp(p, end);
        if (cp == '\r' || cp == '\n') continue;
        const GlyphInfo* g = get_or_load_glyph(cp, size);
        if (g) width += g->advance_x;
        else width += size / 2;
    }
    return width;
}

void font_cache_draw_text(float x, float y, unsigned int color, int size, const std::string& utf8) {
    if (!g_face || !g_atlas || utf8.empty()) return;
    const char* p = utf8.data();
    const char* end = p + utf8.size();
    float pen_x = x;
    float baseline_y = y + size * 0.86f;
    while (p < end) {
        uint32_t cp = next_utf8_cp(p, end);
        if (cp == '\r') continue;
        if (cp == '\n') {
            pen_x = x;
            baseline_y += size * 1.25f;
            continue;
        }
        const GlyphInfo* g = get_or_load_glyph(cp, size);
        if (!g) {
            pen_x += size * 0.5f;
            continue;
        }
        if (g->w > 0 && g->h > 0) {
            vita2d_draw_texture_tint_part(
                g_atlas,
                pen_x + g->left,
                baseline_y - g->top,
                static_cast<float>(g->u),
                static_cast<float>(g->v),
                static_cast<float>(g->w),
                static_cast<float>(g->h),
                color);
        }
        pen_x += g->advance_x;
    }
}
