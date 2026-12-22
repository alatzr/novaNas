#include "config.hpp"
#include "font_cache.hpp"
#include "mod_desk.hpp"
#include "mod_games.hpp"
#include "mod_media.hpp"
#include "mod_read.hpp"
#include "net.hpp"
#include "osk.hpp"
#include "ui.hpp"

#include <algorithm>
#include <psp2/ctrl.h>
#include <psp2/kernel/processmgr.h>
#include <psp2/power.h>
#include <string>

#include "cJSON.h"

namespace {

static int g_tab = 0;  // 0=阅读, 1=游戏, 2=影音, 3=桌搭, 4=设置
static bool g_connected = false;
static bool g_authenticated = false;
static std::string g_conn_msg = "正在连接 NovaNAS...";
static int g_set_focus = 0;
static bool g_modules_inited = false;

static void check_auth_and_connect() {
    g_conn_msg = "探测 LAN / WAN...";
    std::string msg;
    g_connected = net_probe_and_connect(msg);
    g_conn_msg = msg;
    g_authenticated = false;
    if (!g_connected) return;
    HttpResponse r = http_get("/api/auth/status", 6);
    if (r.ok()) {
        cJSON* root = cJSON_Parse(r.body.c_str());
        if (root) {
            g_authenticated = cJSON_IsTrue(cJSON_GetObjectItem(root, "authenticated"));
            cJSON_Delete(root);
        }
    }
    if (g_authenticated && !g_modules_inited) {
        g_modules_inited = true;
        mod_read_init();
        mod_games_init();
        mod_media_init();
        mod_desk_init();
    }
}

static void draw_login_screen(const InputState& in) {
    ui_rect(0, 0, SCREEN_W, SCREEN_H, C_BG_VOID);
    float w = 520, h = 290;
    float x = (SCREEN_W - w) * 0.5f, y = (SCREEN_H - h) * 0.5f;
    ui_card(x, y, w, h, true);
    ui_text_center(x, y + 28, w, C_GOLD, 30, "NovaVita");
    ui_text_center(x, y + 72, w, C_MUTED, 15, "NovaNAS 原生 PS Vita 2000 伴侣");
    ui_text_center(x, y + 110, w, g_connected ? C_OK : C_ERR, 15, g_conn_msg + " (" + net_base_url() + ")");

    ui_button(x + 60, y + 152, w - 120, 44, g_connected ? "× 输入密码登录 NovaNAS" : "× 重新连接", true, true);
    ui_button(x + 60, y + 210, (w - 134) * 0.5f, 38, "△ 设置外网地址", false);
    ui_button(x + 74 + (w - 134) * 0.5f, y + 210, (w - 134) * 0.5f, 38, "□ 设置内网地址", false);

    if (in.is_pressed(SCE_CTRL_CROSS) || in.hit(static_cast<int>(x + 60), static_cast<int>(y + 152), static_cast<int>(w - 120), 44)) {
        if (!g_connected) {
            check_auth_and_connect();
            return;
        }
        std::string pw;
        if (osk_input("输入 NovaNAS 登录密码", "", pw, true, 64)) {
            std::string err;
            if (net_login(pw, err)) {
                ui_toast("登录成功", C_OK);
                check_auth_and_connect();
            } else {
                ui_toast("登录失败: " + err, C_ERR, 3.0f);
            }
        }
    }
    if (in.is_pressed(SCE_CTRL_TRIANGLE)) {
        std::string u;
        if (osk_input("配置外网 WAN 地址 (例 http://ip:8888)", app_config().wan_url, u, false, 128)) {
            app_config().wan_url = u;
            config_save();
            check_auth_and_connect();
        }
    }
    if (in.is_pressed(SCE_CTRL_SQUARE)) {
        std::string u;
        if (osk_input("配置内网 LAN 地址", app_config().lan_url, u, false, 128)) {
            app_config().lan_url = u;
            config_save();
            check_auth_and_connect();
        }
    }
}

static void draw_settings_tab(const InputState& in) {
    // 2-Column Obsidian Card Dashboard (0..3 left card, 4..7 right card)
    const int col = g_set_focus / 4;
    const int row = g_set_focus % 4;
    if (in.is_pressed(SCE_CTRL_DOWN)) g_set_focus = col * 4 + ((row + 1) % 4);
    if (in.is_pressed(SCE_CTRL_UP)) g_set_focus = col * 4 + ((row + 3) % 4);
    if (in.is_pressed(SCE_CTRL_LEFT) || in.is_pressed(SCE_CTRL_RIGHT)) g_set_focus = (1 - col) * 4 + row;

    int pending_action = -1;

    auto activate_setting = [&](int idx) {
        if (idx == 0) {
            std::string u;
            if (osk_input("内网 LAN 地址", app_config().lan_url, u, false, 128)) {
                app_config().lan_url = u;
                config_save();
                check_auth_and_connect();
            }
        } else if (idx == 1) {
            std::string u;
            if (osk_input("外网 WAN 地址 (仅存本机卡内)", app_config().wan_url, u, false, 128)) {
                app_config().wan_url = u;
                config_save();
                check_auth_and_connect();
            }
        } else if (idx == 2) {
            check_auth_and_connect();
            ui_toast(g_connected ? ("已连接: " + g_conn_msg) : "重连失败", g_connected ? C_OK : C_ERR, 2.5f);
        } else if (idx == 3) {
            net_clear_cookie();
            config_save();
            g_authenticated = false;
            ui_toast("已退出登录，请重新输入密码", C_WARN);
        } else if (idx == 4) {
            app_config().book_theme = (app_config().book_theme + 1) % 3;
            config_save();
        } else if (idx == 5) {
            int s = app_config().book_font_size;
            app_config().book_font_size = (s >= 26) ? 16 : (s + 2);
            config_save();
        } else if (idx == 6) {
            app_config().night_dim = !app_config().night_dim;
            config_save();
        } else if (idx == 7) {
            tex_cache_clear();
            ui_toast("已清理封面图片缓存", C_OK, 2.0f);
        }
    };

    // Left Card: Connection Center
    const float lx = 24, ly = 66, cw = 448, ch = 432;
    ui_card(lx, ly, cw, ch, false, RGBA8(16, 20, 31, 236));
    ui_rect(lx + 1, ly + 1, cw - 2, 2, C_GOLD_DIM);
    ui_text(lx + 22, ly + 18, C_GOLD, 19, "网络与连接中心");
    unsigned int badge = net_is_wan() ? C_WARN : (g_connected ? C_OK : C_ERR);
    ui_rect(lx + 22, ly + 50, cw - 44, 34, RGBA8(10, 13, 20, 210));
    ui_border(lx + 22, ly + 50, cw - 44, 34, badge, 1.0f);
    std::string conn_line = (net_is_wan() ? "● WAN 外网 · " : "● LAN 局域网 · ") + net_base_url();
    ui_text(lx + 34, ly + 59, badge, 13, ui_truncate(conn_line, 13, static_cast<int>(cw - 68)));

    const std::string l_titles[4] = {"内网 LAN 地址", "外网 WAN 回源地址", "重新探测 LAN / WAN", "退出当前账号"};
    const std::string l_vals[4] = {
        app_config().lan_url,
        app_config().wan_url.empty() ? "（未设置）" : app_config().wan_url,
        "点击立即测试延迟并切换最优链路",
        "清除本机登录 Cookie",
    };
    for (int i = 0; i < 4; ++i) {
        float ry = ly + 100 + i * 78;
        bool foc = (g_set_focus == i);
        ui_card(lx + 20, ry, cw - 40, 66, foc);
        if (i == 3 && !foc) ui_border(lx + 20, ry, cw - 40, 66, RGBA8(224, 108, 117, 110), 1.0f);
        ui_text(lx + 36, ry + 12, i == 3 ? C_ERR : (foc ? C_GOLD : C_PEARL), 16, l_titles[i]);
        ui_text(lx + 36, ry + 38, C_MUTED, 13, ui_truncate(l_vals[i], 13, static_cast<int>(cw - 76)));
        if (in.hit(static_cast<int>(lx + 20), static_cast<int>(ry), static_cast<int>(cw - 40), 66)) {
            g_set_focus = i;
            pending_action = i;
            ui_consume_touch();
        }
    }

    // Right Card: Reader & System Preferences
    const float rx = 488, ry0 = 66;
    ui_card(rx, ry0, cw, ch, false, RGBA8(16, 20, 31, 236));
    ui_rect(rx + 1, ry0 + 1, cw - 2, 2, C_GOLD_DIM);
    ui_text(rx + 22, ry0 + 18, C_GOLD, 19, "阅读与系统偏好");
    ui_rect(rx + 22, ry0 + 50, cw - 44, 34, RGBA8(10, 13, 20, 210));
    ui_border(rx + 22, ry0 + 50, cw - 44, 34, C_BORDER, 1.0f);
    ui_text(rx + 34, ry0 + 59, C_MUTED, 13, "NovaVita Native · 配置保存于 ux0:data/NovaVita/");

    const char* th_names[3] = {"黑曜石 Obsidian", "暖羊皮 Parchment", "护眼绿 Sage"};
    const std::string r_titles[4] = {"默认阅读主题", "默认阅读字号", "全局夜间暗屏", "清理封面图片缓存"};
    const std::string r_vals[4] = {
        th_names[std::clamp(app_config().book_theme, 0, 2)],
        std::to_string(app_config().book_font_size) + " px  (点击循环 16~26px)",
        app_config().night_dim ? "已开启 (低亮度暖色遮罩)" : "已关闭 (标准显示亮度)",
        "释放 VRAM / RAM 中缓存的漫画与专辑封面",
    };
    for (int i = 0; i < 4; ++i) {
        int id = 4 + i;
        float ry = ry0 + 100 + i * 78;
        bool foc = (g_set_focus == id);
        ui_card(rx + 20, ry, cw - 40, 66, foc);
        ui_text(rx + 36, ry + 12, foc ? C_GOLD : C_PEARL, 16, r_titles[i]);
        ui_text(rx + 36, ry + 38, (i == 2 && app_config().night_dim) ? C_OK : C_MUTED, 13, r_vals[i]);
        if (in.hit(static_cast<int>(rx + 20), static_cast<int>(ry), static_cast<int>(cw - 40), 66)) {
            g_set_focus = id;
            pending_action = id;
            ui_consume_touch();
        }
    }

    ui_text_center(0, SCREEN_H - 28, SCREEN_W, C_MUTED, 12,
                   "方向键 / 触控选择  |  × 确认调整  |  L/R 切换顶部栏目  |  所有凭据仅存本机卡内");

    if (pending_action < 0 && in.is_pressed(SCE_CTRL_CROSS)) {
        pending_action = g_set_focus;
    }
    if (pending_action >= 0) {
        activate_setting(pending_action);
    }
}

}  // namespace

extern "C" int pthread_init(void);

int main(int argc, char* argv[]) {
    (void)argc;
    (void)argv;
    pthread_init();
    scePowerSetArmClockFrequency(444);
    scePowerSetBusClockFrequency(222);
    scePowerSetGpuClockFrequency(222);
    scePowerSetGpuXbarClockFrequency(166);

    config_load();
    ui_init();
    net_init();
    check_auth_and_connect();

    while (true) {
        async_drain_main();
        InputState in = ui_poll_input();

        ui_flush_deferred_frees();
        font_cache_begin_frame();
        vita2d_start_drawing();
        vita2d_clear_screen();

        if (!g_authenticated) {
            draw_login_screen(in);
            ui_draw_toast();
            vita2d_end_drawing();
            vita2d_swap_buffers();
            continue;
        }

        mod_desk_poll_background();

        // Check global 2FA popup first
        int p2fa = mod_desk_pending_2fa_count();
        bool fullscreen = (g_tab == 0 && mod_read_is_fullscreen()) || (g_tab == 2 && mod_media_is_fullscreen());

        if (!fullscreen) {
            ui_draw_topbar(g_tab, "已连接", net_is_wan(), p2fa);
            for (int i = 0; i < 5; ++i) {
                if (in.hit(148 + i * 98, 0, 92, 50)) g_tab = i;
            }
            bool child_wants_lr = (g_tab == 0 && mod_read_wants_lr()) ||
                                  (g_tab == 1 && mod_games_wants_lr()) ||
                                  (g_tab == 2 && mod_media_wants_lr()) ||
                                  (g_tab == 3 && mod_desk_wants_lr());
            if (p2fa == 0 && !child_wants_lr) {
                if (in.is_pressed(SCE_CTRL_LTRIGGER)) g_tab = (g_tab + 4) % 5;
                if (in.is_pressed(SCE_CTRL_RTRIGGER)) g_tab = (g_tab + 1) % 5;
            }
        }

        InputState app_in = in;
        if (p2fa > 0) {
            app_in = InputState{};
        } else if (!fullscreen && mod_games_handle_dl_bar_touch(in)) {
            app_in.touch_tap = false;
            app_in.is_tap = false;
            app_in.swipe_left = false;
            app_in.swipe_right = false;
        }

        switch (g_tab) {
            case 0: mod_read_update_draw(app_in); break;
            case 1: mod_games_update_draw(app_in); break;
            case 2: mod_media_update_draw(app_in); break;
            case 3: mod_desk_update_draw(app_in); break;
            case 4: draw_settings_tab(app_in); break;
        }

        if (!fullscreen) {
            if (g_tab != 2) mod_media_draw_mini_bar();
            mod_games_draw_dl_bar(app_in);
        }
        if (p2fa > 0) {
            mod_desk_draw_2fa_overlay(in);
        }

        ui_draw_night_dim(app_config().night_dim && !fullscreen);
        ui_draw_toast();

        vita2d_end_drawing();
        vita2d_swap_buffers();
    }

    mod_media_shutdown();
    net_shutdown();
    ui_shutdown();
    sceKernelExitProcess(0);
    return 0;
}
