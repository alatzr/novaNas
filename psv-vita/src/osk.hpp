#pragma once
#include <string>

// Opens native PS Vita IME on-screen keyboard and blocks nicely with vita2d redraw until closed.
// Returns true if user pressed OK/Enter, false if cancelled.
bool osk_input(const std::string& title_utf8,
               const std::string& initial_utf8,
               std::string& out_utf8,
               bool is_password = false,
               int max_chars = 128);
