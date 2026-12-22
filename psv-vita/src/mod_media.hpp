#pragma once
#include "ui.hpp"

void mod_media_init();
void mod_media_shutdown();
bool mod_media_is_fullscreen();
bool mod_media_wants_lr();
void mod_media_update_draw(const InputState& in);
void mod_media_draw_mini_bar();
