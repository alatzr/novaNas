#pragma once
#include <string>

bool font_cache_init(const char* font_path);
void font_cache_shutdown();

// Must be called strictly BEFORE vita2d_start_drawing() each frame so any full atlas reset is safe.
void font_cache_begin_frame();

int font_cache_text_width(int size, const std::string& utf8);
void font_cache_draw_text(float x, float y, unsigned int color, int size, const std::string& utf8);
