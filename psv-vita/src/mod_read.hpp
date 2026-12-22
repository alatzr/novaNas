#pragma once
#include "ui.hpp"

void mod_read_init();
bool mod_read_is_fullscreen();
bool mod_read_wants_lr();
void mod_read_update_draw(const InputState& in);
