#pragma once
#include "ui.hpp"

void mod_desk_init();
void mod_desk_poll_background();
int mod_desk_pending_2fa_count();
bool mod_desk_wants_lr();
bool mod_desk_draw_2fa_overlay(const InputState& in);
void mod_desk_update_draw(const InputState& in);
