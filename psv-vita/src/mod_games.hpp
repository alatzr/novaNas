#pragma once
#include "ui.hpp"

void mod_games_init();
bool mod_games_wants_lr();
bool mod_games_handle_dl_bar_touch(const InputState& in);
void mod_games_draw_dl_bar(const InputState& in);
void mod_games_update_draw(const InputState& in);
