#include "mod_desk.hpp"
#include "net.hpp"

#include <algorithm>
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <mutex>
#include <psp2/ctrl.h>
#include <psp2/kernel/processmgr.h>
#include <string>
#include <vector>

#include "cJSON.h"

namespace {

struct PingData {
    std::string time_str = "--:--:--";
    std::string date_str = "----/--/--";
    int nas_bat = 0;
    float nas_temp = 0.0f;
    float nas_cpu = 0.0f;
    float nas_ram = 0.0f;
    float nas_free_gb = 0.0f;
    float nas_total_gb = 0.0f;
    bool proxy_running = false;
    std::string proxy_mode = "rule";
    std::string proxy_group;
    std::string proxy_node;
    bool pc_online = false;
    std::string pc_name = "Fedora PC";
    float pc_cpu = 0.0f;
    float pc_ram = 0.0f;
    float pc_gpu = 0.0f;
    float pc_temp = 0.0f;
    int pc_vol = 0;
    bool pc_muted = false;
    int pending_2fa = 0;
};

struct AuthReq {
    std::string id;
    std::string action;
    std::string title;
    std::string detail;
};

static std::mutex g_mtx;
static PingData g_ping;
static std::vector<AuthReq> g_auth_reqs;
static uint64_t g_last_poll_us = 0;
static std::atomic<bool> g_polling{false};
static uint64_t g_2fa_opened_us = 0;
static std::string g_2fa_last_id;

static int g_btn_focus = 0;
static bool g_node_picker = false;
static std::string g_proxy_group_name;
static std::vector<std::string> g_proxy_nodes;
static int g_node_focus = 0;
static int g_node_scroll = 0;

static std::string json_str(cJSON* o, const char* k, const char* d = "") {
    cJSON* it = cJSON_GetObjectItem(o, k);
    return (cJSON_IsString(it) && it->valuestring) ? it->valuestring : d;
}

static double json_num(cJSON* o, const char* k, double d = 0.0) {
    cJSON* it = cJSON_GetObjectItem(o, k);
    return cJSON_IsNumber(it) ? it->valuedouble : d;
}

static void do_poll() {
    if (g_polling.exchange(true)) return;
    async_run([]() {
        HttpResponse r = http_get("/api/psv/ping", 6);
        PingData pd;
        bool ok = false;
        if (r.ok()) {
            cJSON* root = cJSON_Parse(r.body.c_str());
            if (root) {
                ok = true;
                pd.time_str = json_str(root, "time_str", "--:--:--");
                pd.date_str = json_str(root, "date_str", "");
                pd.pending_2fa = static_cast<int>(json_num(root, "pending_2fa_count", 0));
                if (cJSON* nas = cJSON_GetObjectItem(root, "nas")) {
                    pd.nas_bat = static_cast<int>(json_num(nas, "battery"));
                    pd.nas_temp = static_cast<float>(json_num(nas, "temp"));
                    pd.nas_cpu = static_cast<float>(json_num(nas, "cpu"));
                    pd.nas_ram = static_cast<float>(json_num(nas, "ram_pct"));
                    pd.nas_free_gb = static_cast<float>(json_num(nas, "disk_free_gb"));
                    pd.nas_total_gb = static_cast<float>(json_num(nas, "disk_total_gb"));
                }
                if (cJSON* px = cJSON_GetObjectItem(root, "proxy")) {
                    pd.proxy_running = cJSON_IsTrue(cJSON_GetObjectItem(px, "running"));
                    pd.proxy_mode = json_str(px, "mode", "rule");
                    pd.proxy_group = json_str(px, "active_group");
                    pd.proxy_node = json_str(px, "current_node");
                }
                if (cJSON* pc = cJSON_GetObjectItem(root, "pc")) {
                    pd.pc_online = cJSON_IsTrue(cJSON_GetObjectItem(pc, "online"));
                    pd.pc_name = json_str(pc, "name", "我的电脑");
                    pd.pc_cpu = static_cast<float>(json_num(pc, "cpu"));
                    pd.pc_ram = static_cast<float>(json_num(pc, "ram"));
                    pd.pc_gpu = static_cast<float>(json_num(pc, "gpu"));
                    pd.pc_temp = static_cast<float>(json_num(pc, "temp"));
                    pd.pc_vol = static_cast<int>(json_num(pc, "volume"));
                    pd.pc_muted = cJSON_IsTrue(cJSON_GetObjectItem(pc, "muted"));
                }
                cJSON_Delete(root);
            }
        }
        std::vector<AuthReq> reqs;
        if (ok && pd.pending_2fa > 0) {
            HttpResponse ar = http_get("/api/psv/auth/pending", 5);
            if (ar.ok()) {
                cJSON* root = cJSON_Parse(ar.body.c_str());
                if (root) {
                    cJSON* arr = cJSON_GetObjectItem(root, "requests");
                    if (cJSON_IsArray(arr)) {
                        int n = cJSON_GetArraySize(arr);
                        for (int i = 0; i < n; ++i) {
                            cJSON* it = cJSON_GetArrayItem(arr, i);
                            AuthReq a;
                            a.id = json_str(it, "id");
                            a.action = json_str(it, "action");
                            a.title = json_str(it, "title", "敏感操作确认");
                            a.detail = json_str(it, "detail");
                            if (!a.id.empty()) reqs.push_back(std::move(a));
                        }
                    }
                    cJSON_Delete(root);
                }
            }
        }
        if (ok) {
            std::lock_guard<std::mutex> lk(g_mtx);
            g_ping = std::move(pd);
            g_auth_reqs = std::move(reqs);
        }
        g_polling.store(false);
    });
}

static void send_pc_action(const std::string& json_body, const std::string& ok_msg) {
    async_run([json_body, ok_msg]() {
        HttpResponse r = http_post_json("/api/pc/action", json_body, 10);
        async_run_on_main([r, ok_msg]() {
            if (r.ok()) ui_toast(ok_msg, C_OK);
            else ui_toast("操作失败 HTTP " + std::to_string(r.status), C_ERR);
            do_poll();
        });
    });
}

static void open_proxy_picker() {
    async_run([]() {
        HttpResponse r = http_get("/api/proxy/status", 10);
        if (!r.ok()) {
            async_run_on_main([]() { ui_toast("读取代理节点失败", C_ERR); });
            return;
        }
        std::string gname;
        std::vector<std::string> nodes;
        cJSON* root = cJSON_Parse(r.body.c_str());
        if (root) {
            gname = json_str(root, "active_group");
            cJSON* groups = cJSON_GetObjectItem(root, "groups");
            if (cJSON_IsArray(groups)) {
                int n = cJSON_GetArraySize(groups);
                for (int i = 0; i < n; ++i) {
                    cJSON* g = cJSON_GetArrayItem(groups, i);
                    std::string gn = json_str(g, "name");
                    if (gn == gname || (gname.empty() && i == 0)) {
                        gname = gn;
                        cJSON* all = cJSON_GetObjectItem(g, "all");
                        if (!all) all = cJSON_GetObjectItem(g, "nodes");
                        if (cJSON_IsArray(all)) {
                            int m = cJSON_GetArraySize(all);
                            for (int j = 0; j < m; ++j) {
                                cJSON* nd = cJSON_GetArrayItem(all, j);
                                if (cJSON_IsString(nd)) nodes.push_back(nd->valuestring);
                                else if (cJSON_IsObject(nd)) nodes.push_back(json_str(nd, "name"));
                            }
                        }
                        break;
                    }
                }
            }
            cJSON_Delete(root);
        }
        async_run_on_main([gname, nodes = std::move(nodes)]() mutable {
            if (nodes.empty()) {
                ui_toast("当前无可选代理节点", C_MUTED);
                return;
            }
            g_proxy_group_name = gname;
            g_proxy_nodes = std::move(nodes);
            g_node_focus = 0; g_node_scroll = 0;
            g_node_picker = true;
        });
    });
}

}  // namespace

void mod_desk_init() {
    do_poll();
}

void mod_desk_poll_background() {
    uint64_t now = sceKernelGetProcessTimeWide();
    if (now - g_last_poll_us >= 3000000ULL) {
        g_last_poll_us = now;
        do_poll();
    }
}

int mod_desk_pending_2fa_count() {
    std::lock_guard<std::mutex> lk(g_mtx);
    return static_cast<int>(g_auth_reqs.size());
}

bool mod_desk_wants_lr() {
    return g_node_picker;
}

bool mod_desk_draw_2fa_overlay(const InputState& in) {
    AuthReq cur;
    {
        std::lock_guard<std::mutex> lk(g_mtx);
        if (g_auth_reqs.empty()) {
            g_2fa_last_id.clear();
            return false;
        }
        cur = g_auth_reqs.front();
    }
    uint64_t now = sceKernelGetProcessTimeWide();
    if (cur.id != g_2fa_last_id) {
        g_2fa_last_id = cur.id;
        g_2fa_opened_us = now;
    }
    bool armed = (now - g_2fa_opened_us) >= 400000ULL;

    ui_rect(0, 0, SCREEN_W, SCREEN_H, RGBA8(4, 6, 10, 210));
    float w = 560, h = 230;
    float x = (SCREEN_W - w) * 0.5f, y = (SCREEN_H - h) * 0.5f;
    ui_card(x, y, w, h, true);
    ui_text_center(x, y + 22, w, C_GOLD, 21, "物理 2FA 授权请求");
    ui_text_center(x, y + 66, w, C_PEARL, 19, ui_truncate(cur.title, 19, 520));
    ui_text_center(x, y + 104, w, C_MUTED, 15, ui_truncate(cur.detail, 15, 520));
    ui_button(x + 64, y + 154, 190, 46, "Start 批准执行", true, true);
    ui_button(x + w - 254, y + 154, 190, 46, "○ 拒绝", false, false);

    auto decide = [cur](const char* dec) {
        cJSON* o = cJSON_CreateObject();
        cJSON_AddStringToObject(o, "id", cur.id.c_str());
        cJSON_AddStringToObject(o, "decision", dec);
        char* raw = cJSON_PrintUnformatted(o);
        cJSON_Delete(o);
        std::string body = raw ? raw : "{}";
        if (raw) std::free(raw);
        {
            std::lock_guard<std::mutex> lk(g_mtx);
            g_auth_reqs.erase(
                std::remove_if(g_auth_reqs.begin(), g_auth_reqs.end(),
                               [&](const AuthReq& a) { return a.id == cur.id; }),
                g_auth_reqs.end());
        }
        async_run([body, dec]() {
            HttpResponse r = http_post_json("/api/psv/auth/decide", body, 8);
            async_run_on_main([r, dec]() {
                if (r.ok()) {
                    ui_toast(std::string(dec) == "approve" ? "已批准请求" : "已拒绝请求",
                             std::string(dec) == "approve" ? C_OK : C_WARN);
                } else {
                    ui_toast("2FA 提交失败 HTTP " + std::to_string(r.status), C_ERR);
                }
                do_poll();
            });
        });
    };

    if (armed) {
        if (in.is_pressed(SCE_CTRL_START) || in.hit(static_cast<int>(x + 64), static_cast<int>(y + 154), 190, 46)) {
            decide("approve");
        } else if (in.is_pressed(SCE_CTRL_CIRCLE) || in.hit(static_cast<int>(x + w - 254), static_cast<int>(y + 154), 190, 46)) {
            decide("deny");
        }
    }
    return true;
}

void mod_desk_update_draw(const InputState& in) {
    PingData pd;
    {
        std::lock_guard<std::mutex> lk(g_mtx);
        pd = g_ping;
    }

    if (g_node_picker) {
        ui_card(140, 86, 680, 390, true);
        ui_text(168, 106, C_GOLD, 19, "选择 Mihomo 节点 (" + g_proxy_group_name + ")");
        int total = static_cast<int>(g_proxy_nodes.size());
        if (in.is_pressed(SCE_CTRL_DOWN) && g_node_focus + 1 < total) g_node_focus++;
        if (in.is_pressed(SCE_CTRL_UP) && g_node_focus > 0) g_node_focus--;
        if (in.is_pressed(SCE_CTRL_CIRCLE)) { g_node_picker = false; return; }
        if (in.is_pressed(SCE_CTRL_CROSS) && total > 0) {
            std::string chosen = g_proxy_nodes[g_node_focus];
            cJSON* o = cJSON_CreateObject();
            cJSON_AddStringToObject(o, "group", g_proxy_group_name.c_str());
            cJSON_AddStringToObject(o, "node", chosen.c_str());
            char* raw = cJSON_PrintUnformatted(o);
            cJSON_Delete(o);
            std::string body = raw ? raw : "{}";
            std::free(raw);
            g_node_picker = false;
            async_run([body, chosen]() {
                HttpResponse r = http_post_json("/api/proxy/select", body, 10);
                async_run_on_main([r, chosen]() {
                    ui_toast(r.ok() ? ("已切到 " + chosen) : "切换节点失败", r.ok() ? C_OK : C_ERR);
                    do_poll();
                });
            });
            return;
        }
        constexpr int visible = 7;
        if (g_node_focus < g_node_scroll) g_node_scroll = g_node_focus;
        if (g_node_focus >= g_node_scroll + visible) g_node_scroll = g_node_focus - visible + 1;
        float y = 148;
        for (int i = g_node_scroll; i < std::min(total, g_node_scroll + visible); ++i) {
            bool foc = (i == g_node_focus);
            ui_card(168, y, 624, 38, foc);
            ui_text(184, y + 9, foc ? C_GOLD : C_PEARL, 15, ui_truncate(g_proxy_nodes[i], 15, 580));
            y += 43;
        }
        return;
    }

    // Flip-clock hero card
    ui_card(24, 66, SCREEN_W - 48, 128, false);
    ui_text_center(24, 80, SCREEN_W - 48, C_GOLD, 58, pd.time_str);
    ui_text_center(24, 152, SCREEN_W - 48, C_MUTED, 16, pd.date_str + "   ·   Obsidian Desk Station");

    // Two telemetry cards
    char buf[160];
    // Left: Phone NAS
    ui_card(24, 210, 444, 154, false);
    ui_text(44, 224, C_GOLD, 18, "手机 NovaNAS (nova 2s)");
    std::snprintf(buf, sizeof(buf), "电池 %d%%  ·  温度 %.1f°C", pd.nas_bat, pd.nas_temp);
    ui_text(44, 258, C_PEARL, 16, buf);
    std::snprintf(buf, sizeof(buf), "CPU %.1f%%  ·  RAM %.1f%%  ·  剩余 %.1f/%.1fG",
                  pd.nas_cpu, pd.nas_ram, pd.nas_free_gb, pd.nas_total_gb);
    ui_text(44, 288, C_MUTED, 14, buf);
    std::string ptxt = pd.proxy_running ? ("Mihomo: " + (pd.proxy_node.empty() ? pd.proxy_mode : pd.proxy_node)) : "Mihomo: 未运行";
    ui_text(44, 322, pd.proxy_running ? C_OK : C_MUTED, 14, ui_truncate(ptxt, 14, 400));

    // Right: Fedora PC
    ui_card(492, 210, 444, 154, false);
    ui_text(512, 224, C_GOLD, 18, pd.pc_name);
    ui_text(840, 226, pd.pc_online ? C_OK : C_ERR, 14, pd.pc_online ? "● 在线" : "● 离线");
    if (pd.pc_online) {
        std::snprintf(buf, sizeof(buf), "CPU %.1f%%  ·  GPU %.1f%%  ·  RAM %.1f%%", pd.pc_cpu, pd.pc_gpu, pd.pc_ram);
        ui_text(512, 258, C_PEARL, 16, buf);
        std::snprintf(buf, sizeof(buf), "温度 %.1f°C  ·  音量 %d%% %s", pd.pc_temp, pd.pc_vol, pd.pc_muted ? "(静音)" : "");
        ui_text(512, 288, C_MUTED, 14, buf);
    } else {
        ui_text(512, 266, C_MUTED, 16, "电脑当前离线或休眠");
        ui_text(512, 294, C_MUTED, 14, "可使用下方「唤醒电脑 (WOL)」开机");
    }
    ui_text(512, 322, C_MUTED, 13, "↑ / ↓ 快捷微调电脑音量 ±5%");

    // 6 Macro buttons
    const char* btns[6] = {"唤醒 WOL", "电脑锁屏", "电脑休眠", "静音切换", "切代理节点", "测试 2FA"};
    float bw = 142, bh = 48, gap = 14;
    for (int i = 0; i < 6; ++i) {
        float x = 24 + i * (bw + gap);
        ui_button(x, 386, bw, bh, btns[i], g_btn_focus == i, i == 0);
        if (in.hit(static_cast<int>(x), 386, static_cast<int>(bw), static_cast<int>(bh))) {
            g_btn_focus = i;
            goto trigger_btn;
        }
    }

    if (in.is_pressed(SCE_CTRL_RIGHT)) g_btn_focus = (g_btn_focus + 1) % 6;
    if (in.is_pressed(SCE_CTRL_LEFT)) g_btn_focus = (g_btn_focus + 5) % 6;
    if (in.is_pressed(SCE_CTRL_DOWN)) {
        int v = std::max(0, pd.pc_vol - 5);
        send_pc_action("{\"type\":\"volume\",\"params\":{\"level\":" + std::to_string(v) + "}}", "音量 -> " + std::to_string(v) + "%");
    }
    if (in.is_pressed(SCE_CTRL_UP)) {
        int v = std::min(100, pd.pc_vol + 5);
        send_pc_action("{\"type\":\"volume\",\"params\":{\"level\":" + std::to_string(v) + "}}", "音量 -> " + std::to_string(v) + "%");
    }
    if (in.is_pressed(SCE_CTRL_CROSS)) {
    trigger_btn:
        switch (g_btn_focus) {
            case 0: send_pc_action("{\"type\":\"wol\",\"params\":{}}", "已发送 WOL 唤醒魔术包"); break;
            case 1: send_pc_action("{\"type\":\"power\",\"params\":{\"action\":\"lock\"}}", "已发送锁屏指令"); break;
            case 2: send_pc_action("{\"type\":\"power\",\"params\":{\"action\":\"suspend\"}}", "已发送休眠指令"); break;
            case 3: send_pc_action("{\"type\":\"volume\",\"params\":{\"mute\":\"toggle\"}}", "已切换静音"); break;
            case 4: open_proxy_picker(); break;
            case 5:
                async_run([]() {
                    http_post_json("/api/psv/auth/request",
                                   "{\"action\":\"test\",\"title\":\"测试物理 2FA\",\"detail\":\"按 ○ 批准或 × 拒绝以验证弹窗\"}", 8);
                    async_run_on_main([]() { do_poll(); });
                });
                break;
        }
    }

    ui_text(24, SCREEN_H - 30, C_MUTED, 14, "←/→ 选择  |  × 执行  |  ↑/↓ 电脑音量 ±5%  |  L/R 切顶部栏目");
}
