#include "config.hpp"

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <psp2/io/fcntl.h>
#include <psp2/io/stat.h>
#include <psp2/rtc.h>
#include <vector>

#include "cJSON.h"

static AppConfig g_cfg;

AppConfig& app_config() {
    return g_cfg;
}

void ensure_dir_recursive(const std::string& path) {
    if (path.empty()) return;
    std::string cur;
    size_t pos = 0;
    // Preserve device prefix like "ux0:"
    size_t colon = path.find(':');
    if (colon != std::string::npos) {
        cur = path.substr(0, colon + 1);
        pos = colon + 1;
        if (pos < path.size() && path[pos] == '/') {
            cur.push_back('/');
            pos++;
        }
    }
    while (pos <= path.size()) {
        size_t slash = path.find('/', pos);
        std::string part = (slash == std::string::npos) ? path.substr(pos) : path.substr(pos, slash - pos);
        if (!part.empty()) {
            if (!cur.empty() && cur.back() != ':' && cur.back() != '/') cur.push_back('/');
            cur += part;
            sceIoMkdir(cur.c_str(), 0777);
        }
        if (slash == std::string::npos) break;
        pos = slash + 1;
    }
}

bool file_exists(const std::string& path) {
    SceIoStat st{};
    return sceIoGetstat(path.c_str(), &st) >= 0 && !SCE_S_ISDIR(st.st_mode);
}

long long file_size_bytes(const std::string& path) {
    SceIoStat st{};
    if (sceIoGetstat(path.c_str(), &st) < 0) return -1;
    return static_cast<long long>(st.st_size);
}

long long file_mtime(const std::string& path) {
    SceIoStat st{};
    if (sceIoGetstat(path.c_str(), &st) < 0) return 0;
    SceRtcTick tick{};
    if (sceRtcGetTick(&st.st_mtime, &tick) < 0) return 0;
    // Convert Vita RTC tick (microseconds since 0001-01-01) to Unix epoch seconds
    constexpr unsigned long long kEpochOffset = 62135596800000000ULL;
    if (tick.tick <= kEpochOffset) return 0;
    return static_cast<long long>((tick.tick - kEpochOffset) / 1000000ULL);
}

void config_load() {
    ensure_dir_recursive(kDataDir);
    SceUID fd = sceIoOpen(kConfigPath, SCE_O_RDONLY, 0);
    if (fd < 0) return;
    SceOff sz = sceIoLseek(fd, 0, SCE_SEEK_END);
    sceIoLseek(fd, 0, SCE_SEEK_SET);
    if (sz <= 0 || sz > 65536) {
        sceIoClose(fd);
        return;
    }
    std::string buf(static_cast<size_t>(sz), '\0');
    int n = sceIoRead(fd, &buf[0], static_cast<SceSize>(sz));
    sceIoClose(fd);
    if (n <= 0) return;
    cJSON* root = cJSON_Parse(buf.c_str());
    if (!root) return;
    if (auto* j = cJSON_GetObjectItem(root, "lan_url"); cJSON_IsString(j) && j->valuestring[0]) {
        g_cfg.lan_url = j->valuestring;
    }
    if (auto* j = cJSON_GetObjectItem(root, "wan_url"); cJSON_IsString(j)) {
        g_cfg.wan_url = j->valuestring;
    }
    if (auto* j = cJSON_GetObjectItem(root, "cookie"); cJSON_IsString(j)) {
        g_cfg.cookie = j->valuestring;
    }
    if (auto* j = cJSON_GetObjectItem(root, "book_font_size"); cJSON_IsNumber(j)) {
        int s = j->valueint;
        if (s < 16) s = 16;
        if (s > 26) s = 26;
        // Snap to nearest even size in {16,18,20,22,24,26}
        g_cfg.book_font_size = ((s + 1) / 2) * 2;
        if (g_cfg.book_font_size > 26) g_cfg.book_font_size = 26;
    }
    if (auto* j = cJSON_GetObjectItem(root, "book_theme"); cJSON_IsNumber(j)) {
        int th = j->valueint;
        g_cfg.book_theme = (th >= 0 && th <= 2) ? th : 0;
    }
    if (auto* j = cJSON_GetObjectItem(root, "book_line_space"); cJSON_IsNumber(j)) {
        int ls = j->valueint;
        g_cfg.book_line_space = (ls >= 0 && ls <= 2) ? ls : 1;
    }
    if (auto* j = cJSON_GetObjectItem(root, "night_dim"); cJSON_IsBool(j)) {
        g_cfg.night_dim = cJSON_IsTrue(j);
    }
    if (auto* j = cJSON_GetObjectItem(root, "comic_fit_width"); cJSON_IsBool(j)) {
        g_cfg.comic_fit_width = cJSON_IsTrue(j);
    }
    cJSON_Delete(root);
}

void config_save() {
    ensure_dir_recursive(kDataDir);
    cJSON* root = cJSON_CreateObject();
    cJSON_AddStringToObject(root, "lan_url", g_cfg.lan_url.c_str());
    cJSON_AddStringToObject(root, "wan_url", g_cfg.wan_url.c_str());
    cJSON_AddStringToObject(root, "cookie", g_cfg.cookie.c_str());
    cJSON_AddNumberToObject(root, "book_font_size", g_cfg.book_font_size);
    cJSON_AddNumberToObject(root, "book_theme", g_cfg.book_theme);
    cJSON_AddNumberToObject(root, "book_line_space", g_cfg.book_line_space);
    cJSON_AddBoolToObject(root, "night_dim", g_cfg.night_dim);
    cJSON_AddBoolToObject(root, "comic_fit_width", g_cfg.comic_fit_width);
    char* raw = cJSON_Print(root);
    cJSON_Delete(root);
    if (!raw) return;
    std::string tmp = std::string(kConfigPath) + ".tmp";
    SceUID fd = sceIoOpen(tmp.c_str(), SCE_O_WRONLY | SCE_O_CREAT | SCE_O_TRUNC, 0777);
    if (fd >= 0) {
        int written = sceIoWrite(fd, raw, std::strlen(raw));
        sceIoClose(fd);
        if (written == static_cast<int>(std::strlen(raw))) {
            sceIoRemove(kConfigPath);
            sceIoRename(tmp.c_str(), kConfigPath);
        } else {
            sceIoRemove(tmp.c_str());
        }
    }
    std::free(raw);
}
