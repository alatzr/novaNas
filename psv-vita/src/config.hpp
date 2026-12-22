#pragma once
#include <string>

struct AppConfig {
    std::string lan_url = "http://192.168.1.222:8888";
    std::string wan_url = "";
    std::string cookie = "";
    int book_font_size = 20;   // 16, 18, 20, 22, 24, 26
    int book_theme = 0;        // 0=黑曜石, 1=暖羊皮, 2=护眼绿
    int book_line_space = 1;   // 0=紧凑, 1=适中, 2=宽松
    bool night_dim = false;
    bool comic_fit_width = true;
};

constexpr const char* kDataDir = "ux0:data/NovaVita";
constexpr const char* kConfigPath = "ux0:data/NovaVita/config.json";

void ensure_dir_recursive(const std::string& path);
bool file_exists(const std::string& path);
long long file_mtime(const std::string& path);
long long file_size_bytes(const std::string& path);

AppConfig& app_config();
void config_load();
void config_save();
