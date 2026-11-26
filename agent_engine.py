#!/usr/bin/env python3
"""
NovaNAS Nanobot-style Agent Runtime
Inspired by HKUDS/nanobot:
- File-based long-term memory (MEMORY.md + HISTORY.md)
- Markdown Skills plugin system (skills/*.md)
- Proactive Cron scheduler (cron.json + background runner)
- Rich NAS + Web + File + Shell ToolRegistry with multi-step AgentLoop
"""
import html as _html
import json
import os
import re
import shutil
import ssl
import subprocess
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import quote, urlencode, urlparse

AGENT_LOCK = threading.Lock()

DEFAULT_SKILLS = {
    "nas_ops.md": {
        "name": "NAS 巡检与运维专家",
        "enabled": True,
        "content": (
            "# NAS 巡检与运维专家\n"
            "当用户要求检查 NAS 状态、排查服务异常或做系统体检时：\n"
            "1. 调用 `get_nas_status` 获取 CPU、内存、磁盘、电池温度与各服务状态；\n"
            "2. 若电池温度 > 40°C 或磁盘使用率 > 85%，主动给出风险提示与优化建议；\n"
            "3. 若某个服务离线且用户授权重启，可调用 `service_control` 重启对应服务。\n"
        ),
    },
    "media_curator.md": {
        "name": "影音与磁力下载管家",
        "enabled": True,
        "content": (
            "# 影音与磁力下载管家\n"
            "当用户询问电影、剧集、磁力下载或漫画库时：\n"
            "1. 使用 `qbittorrent_status` 查看当前下载任务与 DHT 节点；\n"
            "2. 使用 `list_or_search_files` 检查 `/Movies`、`/Downloads` 目录；\n"
            "3. 当用户给出磁力链接（magnet:?...）时，直接调用 `qbittorrent_add_magnet` 添加下载并回报结果。\n"
        ),
    },
    "daily_briefing.md": {
        "name": "联网资讯与早报摘要",
        "enabled": True,
        "content": (
            "# 联网资讯与早报摘要\n"
            "当用户需要最新新闻、科技资讯、天气或热点总结时：\n"
            "1. 使用 `web_search` 检索最新信息，必要时用 `fetch_webpage` 阅读关键页面；\n"
            "2. 用简洁的分点 Markdown 总结，并附上关键来源链接；\n"
            "3. 若用户要求同步到手机/电脑，调用 `add_clipboard_note` 写入跨端剪贴板。\n"
        ),
    },
    "research_notes.md": {
        "name": "深度调研与归档助手",
        "enabled": True,
        "content": (
            "# 深度调研与归档助手\n"
            "当用户要求整理资料、写报告或长期保存信息时：\n"
            "1. 结合 `web_search` / `fetch_webpage` / `read_text_file` 收集素材；\n"
            "2. 若属于用户长期偏好或重要事实，主动调用 `memory_save` 写入 `MEMORY.md`；\n"
            "3. 若需保存为独立文档，调用 `write_text_file` 写入 `/Notes/` 目录。\n"
        ),
    },
}

DEFAULT_MEMORY_MD = (
    "# NovaNAS Agent 长期记忆 (MEMORY.md)\n\n"
    "- 设备：Huawei nova 2s (Kirin 960, 6GB RAM, Termux + Alpine proot)\n"
    "- 外网域名：https://gdynas.top\n"
    "- 偏好：回复简洁清晰，优先使用中文 Markdown。\n"
)


class NanoAgentRuntime:
    def __init__(self, base_dir: str, nas_root: str, host_api: dict):
        self.base_dir = base_dir
        self.nas_root = nas_root
        self.host = host_api  # callbacks provided by server.py

        self.workspace_dir = os.path.join(base_dir, "agent_workspace")
        self.skills_dir = os.path.join(self.workspace_dir, "skills")
        self.memory_path = os.path.join(self.workspace_dir, "MEMORY.md")
        self.history_log_path = os.path.join(self.workspace_dir, "HISTORY.md")
        self.cron_path = os.path.join(self.workspace_dir, "cron.json")
        self.skills_meta_path = os.path.join(self.workspace_dir, "skills_meta.json")
        self.config_path = os.path.join(base_dir, "ai_config.json")
        self.sessions_path = os.path.join(base_dir, "ai_history.json")

        self._ensure_workspace()

    def _ensure_workspace(self):
        os.makedirs(self.skills_dir, exist_ok=True)
        if not os.path.isfile(self.memory_path):
            with open(self.memory_path, "w", encoding="utf-8") as f:
                f.write(DEFAULT_MEMORY_MD)
        if not os.path.isfile(self.history_log_path):
            with open(self.history_log_path, "w", encoding="utf-8") as f:
                f.write("# NovaNAS Agent 事件日志 (HISTORY.md)\n\n")
        meta = self._load_json(self.skills_meta_path, {})
        meta_changed = False
        for fn, info in DEFAULT_SKILLS.items():
            fp = os.path.join(self.skills_dir, fn)
            if not os.path.isfile(fp):
                with open(fp, "w", encoding="utf-8") as f:
                    f.write(info["content"])
            if fn not in meta:
                meta[fn] = {"name": info["name"], "enabled": info["enabled"]}
                meta_changed = True
        if meta_changed:
            self._save_json(self.skills_meta_path, meta)

    def _load_json(self, path: str, default):
        try:
            with open(path, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return default

    def _save_json(self, path: str, data):
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp, path)

    # ---------------- Config ----------------
    def normalize_base(self, url: str) -> str:
        u = (url or "").strip().rstrip("/")
        if not u:
            return "https://aihub.dog/v1"
        if not u.endswith("/v1"):
            u += "/v1"
        return u

    def load_config(self) -> dict:
        default_prompt = (
            "你是基于 nanobot 架构的 NovaNAS 个人智能体管家，运行在用户的华为 nova 2s 私有云 NAS 上。"
            "你拥有长期记忆（MEMORY.md / HISTORY.md）、可插拔技能（Skills）、定时任务（Cron）以及完整的 NAS 与联网工具。"
            "执行操作前主动选择最合适的工具，回答保持简洁清晰，使用中文 Markdown 格式。"
        )
        saved = self._load_json(self.config_path, {})
        if not isinstance(saved, dict):
            saved = {}

        profiles = saved.get("profiles")
        if not isinstance(profiles, list) or not profiles:
            # Auto-migrate legacy single-profile config
            profiles = [{
                "id": "p_default",
                "name": saved.get("profile_name") or "AIHub (默认)",
                "base_url": self.normalize_base(saved.get("base_url") or "https://aihub.dog/v1"),
                "api_key": (saved.get("api_key") or "").strip(),
                "model": (saved.get("model") or "gpt-6.2-sol").strip(),
                "use_proxy": bool(saved.get("use_proxy", False)),
            }]
        else:
            for p in profiles:
                p["base_url"] = self.normalize_base(p.get("base_url") or "")
                p["api_key"] = (p.get("api_key") or "").strip()
                p["model"] = (p.get("model") or "gpt-6.2-sol").strip()
                p["use_proxy"] = bool(p.get("use_proxy", False))
                p["name"] = (p.get("name") or p.get("id") or "未命名配置").strip()

        active_id = str(saved.get("active_profile") or profiles[0]["id"])
        active = next((p for p in profiles if p.get("id") == active_id), profiles[0])

        return {
            "active_profile": active["id"],
            "profiles": profiles,
            "base_url": active["base_url"],
            "api_key": active["api_key"],
            "model": active["model"],
            "use_proxy": active["use_proxy"],
            "enable_tools": bool(saved.get("enable_tools", True)),
            "enable_shell": bool(saved.get("enable_shell", False)),
            "system_prompt": saved.get("system_prompt") if saved.get("system_prompt") is not None else default_prompt,
        }

    def _persist_config(self, cfg: dict):
        data = {
            "active_profile": cfg["active_profile"],
            "profiles": cfg["profiles"],
            "enable_tools": bool(cfg.get("enable_tools", True)),
            "enable_shell": bool(cfg.get("enable_shell", False)),
            "system_prompt": str(cfg.get("system_prompt") or "")[:4000],
        }
        self._save_json(self.config_path, data)
        try:
            os.chmod(self.config_path, 0o600)
        except OSError:
            pass

    def get_public_config(self) -> dict:
        cfg = self.load_config()
        pub_profiles = []
        for p in cfg["profiles"]:
            k = p.get("api_key") or ""
            masked = (k[:6] + "..." + k[-4:]) if len(k) > 12 else ("已配置" if k else "")
            pub_profiles.append({
                "id": p["id"],
                "name": p["name"],
                "base_url": p["base_url"],
                "has_key": bool(k),
                "api_key_masked": masked,
                "model": p["model"],
                "use_proxy": bool(p.get("use_proxy", False)),
            })
        active = next((p for p in pub_profiles if p["id"] == cfg["active_profile"]), pub_profiles[0])
        return {
            "active_profile": cfg["active_profile"],
            "profiles": pub_profiles,
            "base_url": active["base_url"],
            "has_key": active["has_key"],
            "api_key_masked": active["api_key_masked"],
            "model": active["model"],
            "use_proxy": active["use_proxy"],
            "enable_tools": cfg["enable_tools"],
            "enable_shell": cfg["enable_shell"],
            "system_prompt": cfg["system_prompt"],
        }

    def save_config(self, updates: dict):
        with AGENT_LOCK:
            cfg = self.load_config()
            act = str(updates.get("action") or "save_profile")
            profiles = list(cfg["profiles"])

            if act == "switch":
                pid = str(updates.get("profile_id") or "")
                if any(p["id"] == pid for p in profiles):
                    cfg["active_profile"] = pid
            elif act == "delete_profile":
                pid = str(updates.get("profile_id") or "")
                if len(profiles) > 1:
                    profiles = [p for p in profiles if p["id"] != pid]
                    cfg["profiles"] = profiles
                    if cfg["active_profile"] == pid:
                        cfg["active_profile"] = profiles[0]["id"]
            else:
                # save_profile (create or update) + global options
                pid = str(updates.get("profile_id") or "").strip()
                existing = next((p for p in profiles if p["id"] == pid), None) if pid else None
                if existing is None:
                    pid = f"p_{int(time.time() * 1000)}"
                    existing = {
                        "id": pid,
                        "name": "新 API 配置",
                        "base_url": "https://api.openai.com/v1",
                        "api_key": "",
                        "model": "gpt-4o-mini",
                        "use_proxy": False,
                    }
                    profiles.append(existing)
                if str(updates.get("name") or "").strip():
                    existing["name"] = str(updates["name"]).strip()[:50]
                if "base_url" in updates and str(updates.get("base_url") or "").strip():
                    existing["base_url"] = self.normalize_base(str(updates["base_url"]))
                if str(updates.get("api_key") or "").strip():
                    existing["api_key"] = str(updates["api_key"]).strip()
                if str(updates.get("model") or "").strip():
                    existing["model"] = str(updates["model"]).strip()
                if "use_proxy" in updates:
                    existing["use_proxy"] = bool(updates["use_proxy"])
                cfg["profiles"] = profiles
                if updates.get("set_active", True):
                    cfg["active_profile"] = existing["id"]

            for bkey in ("enable_tools", "enable_shell"):
                if bkey in updates:
                    cfg[bkey] = bool(updates[bkey])
            if "system_prompt" in updates:
                cfg["system_prompt"] = str(updates.get("system_prompt") or "")[:4000]

            self._persist_config(cfg)
            return self.get_public_config()

    # ---------------- Memory (MEMORY.md + HISTORY.md) ----------------
    def read_memory(self) -> dict:
        mem = ""
        hist = ""
        try:
            mem = open(self.memory_path, encoding="utf-8", errors="replace").read()
        except OSError:
            pass
        try:
            lines = open(self.history_log_path, encoding="utf-8", errors="replace").read().splitlines()
            hist = "\n".join(lines[-80:])
        except OSError:
            pass
        return {"memory": mem, "history": hist}

    def write_memory(self, content: str):
        with AGENT_LOCK:
            with open(self.memory_path, "w", encoding="utf-8") as f:
                f.write(content[:20000])

    def append_history(self, event_text: str):
        ts = time.strftime("%Y-%m-%d %H:%M", time.localtime())
        line = f"- [{ts}] {event_text.strip()}\n"
        with AGENT_LOCK:
            with open(self.history_log_path, "a", encoding="utf-8") as f:
                f.write(line)

    # ---------------- Skills (skills/*.md) ----------------
    def list_skills(self) -> list:
        meta = self._load_json(self.skills_meta_path, {})
        items = []
        for fn in sorted(os.listdir(self.skills_dir)):
            if not fn.endswith(".md"):
                continue
            fp = os.path.join(self.skills_dir, fn)
            if not os.path.isfile(fp):
                continue
            try:
                content = open(fp, encoding="utf-8", errors="replace").read()
            except OSError:
                content = ""
            m = meta.get(fn, {})
            items.append({
                "id": fn,
                "name": m.get("name") or fn[:-3],
                "enabled": bool(m.get("enabled", True)),
                "content": content,
            })
        return items

    def save_skill(self, skill_id: str, name: str, content: str, enabled: bool = True) -> list:
        sid = re.sub(r"[^a-zA-Z0-9_\u4e00-\u9fff-]+", "_", (skill_id or name or "skill").replace(".md", "")).strip("_")
        if not sid:
            sid = f"skill_{int(time.time())}"
        fn = sid + ".md"
        with AGENT_LOCK:
            with open(os.path.join(self.skills_dir, fn), "w", encoding="utf-8") as f:
                f.write(content[:12000])
            meta = self._load_json(self.skills_meta_path, {})
            meta[fn] = {"name": (name or sid).strip()[:60], "enabled": bool(enabled)}
            self._save_json(self.skills_meta_path, meta)
        return self.list_skills()

    def toggle_skill(self, skill_id: str, enabled: bool) -> list:
        fn = os.path.basename(skill_id)
        with AGENT_LOCK:
            meta = self._load_json(self.skills_meta_path, {})
            cur = meta.get(fn, {"name": fn[:-3]})
            cur["enabled"] = bool(enabled)
            meta[fn] = cur
            self._save_json(self.skills_meta_path, meta)
        return self.list_skills()

    def delete_skill(self, skill_id: str) -> list:
        fn = os.path.basename(skill_id)
        fp = os.path.join(self.skills_dir, fn)
        with AGENT_LOCK:
            if os.path.isfile(fp):
                try:
                    os.remove(fp)
                except OSError:
                    pass
            meta = self._load_json(self.skills_meta_path, {})
            meta.pop(fn, None)
            self._save_json(self.skills_meta_path, meta)
        return self.list_skills()

    # ---------------- Cron Scheduled Tasks ----------------
    def list_crons(self) -> list:
        return self._load_json(self.cron_path, [])

    def add_cron(self, name: str, prompt: str, interval_minutes: int = 0, daily_time: str = "", enabled: bool = True) -> list:
        now = int(time.time())
        task = {
            "id": f"cron_{int(time.time() * 1000)}",
            "name": (name or prompt[:20] or "定时任务").strip()[:60],
            "prompt": prompt.strip()[:2000],
            "interval_minutes": max(0, int(interval_minutes or 0)),
            "daily_time": (daily_time or "").strip(),  # e.g. "08:00"
            "enabled": bool(enabled),
            "last_run": 0,
            "last_result": "",
            "created": now,
        }
        with AGENT_LOCK:
            crons = self._load_json(self.cron_path, [])
            crons.insert(0, task)
            self._save_json(self.cron_path, crons[:30])
        return self.list_crons()

    def toggle_cron(self, cron_id: str, enabled: bool) -> list:
        with AGENT_LOCK:
            crons = self._load_json(self.cron_path, [])
            for c in crons:
                if c.get("id") == cron_id:
                    c["enabled"] = bool(enabled)
            self._save_json(self.cron_path, crons)
        return self.list_crons()

    def delete_cron(self, cron_id: str) -> list:
        with AGENT_LOCK:
            crons = [c for c in self._load_json(self.cron_path, []) if c.get("id") != cron_id]
            self._save_json(self.cron_path, crons)
        return self.list_crons()

    def run_cron_now(self, cron_id: str) -> dict:
        crons = self.list_crons()
        task = next((c for c in crons if c.get("id") == cron_id), None)
        if not task:
            raise RuntimeError("定时任务不存在")
        res = self.chat(session_id=f"cron_{cron_id}", user_msg=f"[定时任务：{task['name']}]\n{task['prompt']}")
        now = int(time.time())
        with AGENT_LOCK:
            crons = self._load_json(self.cron_path, [])
            for c in crons:
                if c.get("id") == cron_id:
                    c["last_run"] = now
                    c["last_result"] = (res.get("reply") or "")[:600]
            self._save_json(self.cron_path, crons)
        self.append_history(f"定时任务「{task['name']}」执行完成")
        return {"ok": True, "reply": res.get("reply", ""), "tools": res.get("tools", []), "crons": self.list_crons()}

    def start_cron_daemon(self):
        def _loop():
            while True:
                time.sleep(30)
                try:
                    now = int(time.time())
                    hm = time.strftime("%H:%M", time.localtime(now))
                    today = time.strftime("%Y-%m-%d", time.localtime(now))
                    for c in self.list_crons():
                        if not c.get("enabled"):
                            continue
                        last = int(c.get("last_run") or 0)
                        due = False
                        dt = (c.get("daily_time") or "").strip()
                        iv = int(c.get("interval_minutes") or 0)
                        if dt and dt == hm:
                            last_day = time.strftime("%Y-%m-%d", time.localtime(last)) if last else ""
                            if last_day != today:
                                due = True
                        elif iv >= 5 and (now - last) >= iv * 60:
                            due = True
                        if due:
                            try:
                                self.run_cron_now(c["id"])
                            except Exception:
                                pass
                except Exception:
                    pass
        threading.Thread(target=_loop, daemon=True).start()

    # ---------------- LLM HTTP & Models ----------------
    def http_request(self, method: str, endpoint: str, payload=None, cfg=None, timeout: int = 90):
        cfg = cfg or self.load_config()
        api_key = (cfg.get("api_key") or "").strip()
        if not api_key:
            raise RuntimeError("尚未配置 API Key，请点击右上角「API 设置」填写")
        url = self.normalize_base(cfg.get("base_url", "")) + endpoint
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "User-Agent": "NovaNAS-NanoAgent/2.0",
        }
        proxy_url = self.host["get_proxy"]() if cfg.get("use_proxy") else ""
        opener = self.host["build_opener"](proxy_url)
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with opener.open(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8", errors="replace"))
        except urllib.error.HTTPError as e:
            err_body = ""
            try:
                err_body = e.read().decode("utf-8", errors="replace")[:400]
            except Exception:
                pass
            raise RuntimeError(f"API HTTP {e.code}: {err_body or e.reason}")

    def list_models(self) -> list:
        data = self.http_request("GET", "/models", None, timeout=15)
        items = data.get("data") or []
        return sorted([str(m.get("id")) for m in items if isinstance(m, dict) and m.get("id")])

    # ---------------- ToolRegistry ----------------
    def get_tools_spec(self, enable_shell: bool = False) -> list:
        tools = [
            {
                "type": "function",
                "function": {
                    "name": "get_nas_status",
                    "description": "获取 NovaNAS 手机实时状态：CPU、内存、存储空间、电池电量与温度、运行时间、IP 及服务状态。",
                    "parameters": {"type": "object", "properties": {}, "required": []},
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "service_control",
                    "description": "重启或启停 NAS 服务（支持 openlist、qbittorrent、minidlna、cloudflared）。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "service": {"type": "string", "enum": ["openlist", "qbittorrent", "minidlna", "cloudflared"]},
                            "action": {"type": "string", "enum": ["start", "stop", "restart"]},
                        },
                        "required": ["service", "action"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "list_or_search_files",
                    "description": "浏览 NAS 目录或按关键词全盘搜索文件。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "path": {"type": "string", "description": "目录路径，如 '/'、'/Movies'、'/Downloads'"},
                            "query": {"type": "string", "description": "可选搜索关键词"},
                        },
                        "required": [],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "read_text_file",
                    "description": "读取 NAS 文本/Markdown/JSON/代码文件内容（前 6000 字符）。",
                    "parameters": {
                        "type": "object",
                        "properties": {"path": {"type": "string"}},
                        "required": ["path"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "write_text_file",
                    "description": "在 NAS 中创建或写入文本/Markdown 文件（如保存调研报告到 /Notes/xxx.md）。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "path": {"type": "string", "description": "相对路径，如 '/Notes/report.md'"},
                            "content": {"type": "string", "description": "文件内容"},
                        },
                        "required": ["path", "content"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "memory_save",
                    "description": "将重要长期事实或用户偏好追加/更新到永久记忆 MEMORY.md 中。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "note": {"type": "string", "description": "要长期记住的一条事实或偏好"},
                        },
                        "required": ["note"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "memory_search",
                    "description": "在历史事件日志 HISTORY.md 中按关键词搜索过往记录。",
                    "parameters": {
                        "type": "object",
                        "properties": {"query": {"type": "string"}},
                        "required": ["query"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "cron_manage",
                    "description": "查看、创建或删除 Agent 后台定时任务（支持每天固定时间 HH:MM 或间隔分钟）。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "action": {"type": "string", "enum": ["list", "add", "delete"]},
                            "name": {"type": "string", "description": "任务名称（add 时用）"},
                            "prompt": {"type": "string", "description": "定时执行时发给 Agent 的指令（add 时用）"},
                            "daily_time": {"type": "string", "description": "每天几点执行，如 '08:00'"},
                            "interval_minutes": {"type": "integer", "description": "每隔多少分钟执行一次（>=5）"},
                            "id": {"type": "string", "description": "要删除的任务 ID（delete 时用）"},
                        },
                        "required": ["action"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "get_clipboard_notes",
                    "description": "读取跨端临时剪贴板中最近的文字、图片与文件列表。",
                    "parameters": {"type": "object", "properties": {}, "required": []},
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "add_clipboard_note",
                    "description": "写入一段文字或总结到跨端临时剪贴板（24小时自动释放）。",
                    "parameters": {
                        "type": "object",
                        "properties": {"text": {"type": "string"}},
                        "required": ["text"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "qbittorrent_status",
                    "description": "查看 qBittorrent 磁力下载进度、速度、DHT 节点与任务列表。",
                    "parameters": {"type": "object", "properties": {}, "required": []},
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "qbittorrent_add_magnet",
                    "description": "添加磁力链接或种子 URL 到 qBittorrent 开始下载。",
                    "parameters": {
                        "type": "object",
                        "properties": {"url": {"type": "string"}},
                        "required": ["url"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "list_local_comics",
                    "description": "查看本地漫画书架（/Comics）中的所有漫画及阅读进度。",
                    "parameters": {"type": "object", "properties": {}, "required": []},
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "web_search",
                    "description": "联网搜索实时资讯、新闻、天气、教程与资料。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "query": {"type": "string"},
                            "max_results": {"type": "integer"},
                        },
                        "required": ["query"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "fetch_webpage",
                    "description": "联网抓取并提取指定 http/https 网页的正文纯文本内容。",
                    "parameters": {
                        "type": "object",
                        "properties": {"url": {"type": "string"}},
                        "required": ["url"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "wake_on_lan",
                    "description": "通过局域网魔术包（Wake-on-LAN）远程唤醒家里电脑。可传已保存设备名/ID 或直接传 MAC 地址。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "device": {"type": "string", "description": "已保存的设备名或 ID"},
                            "mac": {"type": "string", "description": "可选：直接指定 MAC 地址（如 AA:BB:CC:DD:EE:FF）"},
                        },
                        "required": [],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "ytdlp_download",
                    "description": "使用 yt-dlp 后台下载 B站/YouTube/抖音/X 等在线视频为 MP4（存进 /Movies）或提取 MP3 音频（存进 /Music）。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "url": {"type": "string", "description": "视频或音乐页面链接"},
                            "mode": {"type": "string", "enum": ["video", "audio"], "description": "video 下视频，audio 提取 MP3"},
                        },
                        "required": ["url"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "add_bill_records",
                    "description": "将用户发送的消费或收入账单整理并写入 NovaNAS 账单统计系统。支持一次批量记入多条记录。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "items": {
                                "type": "array",
                                "description": "要记入的账单条目列表",
                                "items": {
                                    "type": "object",
                                    "properties": {
                                        "date": {"type": "string", "description": "日期 YYYY-MM-DD（根据当前日期换算今天/昨天等）"},
                                        "type": {"type": "string", "enum": ["expense", "income"], "description": "expense=支出, income=收入"},
                                        "amount": {"type": "number", "description": "正数金额（元）"},
                                        "category": {"type": "string", "description": "分类：餐饮/交通/购物/娱乐/居住/会员订阅/医疗/社交/其他/工资/兼职/理财/退款"},
                                        "note": {"type": "string", "description": "商户名或消费说明"},
                                    },
                                    "required": ["amount", "category"],
                                },
                            },
                        },
                        "required": ["items"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "query_bills_summary",
                    "description": "查询 NovaNAS 账单统计系统的月度消费汇总、预算使用率、各分类占比及最近明细。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "month": {"type": "string", "description": "月份 YYYY-MM（留空默认本月，传 all 查全部）"},
                        },
                        "required": [],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "pc_remote_control",
                    "description": "远程查看或控制家里的 Fedora 44 电脑：查状态(status)、远程开机(wol)、锁屏/休眠/重启/定时关机/取消关机(power)、调音量或静音(volume)、隔空打开网页(open_url)、推送剪贴板(clipboard)。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "type": {"type": "string", "enum": ["status", "wol", "power", "volume", "open_url", "clipboard"], "description": "操作类型"},
                            "action": {"type": "string", "description": "当 type=power 时：lock / suspend / reboot / shutdown / cancel_shutdown"},
                            "minutes": {"type": "integer", "description": "当 action=shutdown 时的延迟分钟数（0=立即关机）"},
                            "level": {"type": "integer", "description": "当 type=volume 时的音量 0-100"},
                            "mute": {"type": "boolean", "description": "当 type=volume 时是否静音"},
                            "url": {"type": "string", "description": "当 type=open_url 时的网址"},
                            "text": {"type": "string", "description": "当 type=clipboard 时的文本"},
                        },
                        "required": ["type"],
                    },
                },
            },
        ]
        if enable_shell:
            tools.append({
                "type": "function",
                "function": {
                    "name": "run_shell",
                    "description": "在手机 Termux 环境中执行安全的只读或轻量运维 Shell 命令（超时 15 秒）。",
                    "parameters": {
                        "type": "object",
                        "properties": {"command": {"type": "string"}},
                        "required": ["command"],
                    },
                },
            })
        return tools

    def execute_tool(self, name: str, args: dict, enable_shell: bool = False) -> str:
        try:
            if name == "get_nas_status":
                return json.dumps(self.host["get_nas_status"](), ensure_ascii=False)

            if name == "service_control":
                svc = str(args.get("service") or "")
                act = str(args.get("action") or "")
                if svc not in ("openlist", "qbittorrent", "minidlna", "cloudflared") or act not in ("start", "stop", "restart"):
                    return json.dumps({"error": "不支持的服务或操作"}, ensure_ascii=False)
                out = subprocess.check_output(
                    [os.path.expanduser("~/nas.sh"), "svc", svc, act],
                    stderr=subprocess.STDOUT,
                    timeout=15,
                ).decode("utf-8", "ignore")
                self.append_history(f"执行服务控制：{svc} {act}")
                return json.dumps({"ok": True, "output": out[:400]}, ensure_ascii=False)

            if name == "list_or_search_files":
                return self.host["list_or_search_files"](args)

            if name == "read_text_file":
                return self.host["read_text_file"](args)

            if name == "write_text_file":
                rel = str(args.get("path") or "").strip()
                content = str(args.get("content") or "")
                full = self.host["safe_nas_path"](rel)
                os.makedirs(os.path.dirname(full), exist_ok=True)
                with open(full, "w", encoding="utf-8") as f:
                    f.write(content[:200000])
                self.append_history(f"写入文件 {rel} ({len(content)} 字符)")
                return json.dumps({"ok": True, "path": rel, "bytes": len(content.encode("utf-8"))}, ensure_ascii=False)

            if name == "memory_save":
                note = str(args.get("note") or "").strip()
                if not note:
                    return json.dumps({"error": "记忆内容为空"}, ensure_ascii=False)
                cur = self.read_memory()["memory"].rstrip()
                ts = time.strftime("%Y-%m-%d", time.localtime())
                self.write_memory(f"{cur}\n- [{ts}] {note}\n")
                self.append_history(f"更新长期记忆：{note[:80]}")
                return json.dumps({"ok": True, "saved": note}, ensure_ascii=False)

            if name == "memory_search":
                q = str(args.get("query") or "").strip().lower()
                hist = self.read_memory()["history"].splitlines()
                hits = [l for l in hist if not q or q in l.lower()][-20:]
                return json.dumps({"matches": hits}, ensure_ascii=False)

            if name == "cron_manage":
                act = str(args.get("action") or "list")
                if act == "list":
                    return json.dumps({"crons": self.list_crons()}, ensure_ascii=False)
                if act == "add":
                    crons = self.add_cron(
                        str(args.get("name") or ""),
                        str(args.get("prompt") or ""),
                        int(args.get("interval_minutes") or 0),
                        str(args.get("daily_time") or ""),
                    )
                    return json.dumps({"ok": True, "count": len(crons)}, ensure_ascii=False)
                if act == "delete":
                    crons = self.delete_cron(str(args.get("id") or ""))
                    return json.dumps({"ok": True, "count": len(crons)}, ensure_ascii=False)

            if name == "get_clipboard_notes":
                return self.host["get_clipboard_notes"]()

            if name == "add_clipboard_note":
                return self.host["add_clipboard_note"](str(args.get("text") or ""))

            if name == "qbittorrent_status":
                return self.host["qbittorrent_status"]()

            if name == "qbittorrent_add_magnet":
                res = self.host["qbittorrent_add_magnet"](str(args.get("url") or ""))
                self.append_history("通过 Agent 添加了磁力下载任务")
                return res

            if name == "list_local_comics":
                return self.host["list_local_comics"]()

            if name == "web_search":
                query = str(args.get("query") or "").strip()
                limit = max(1, min(10, int(args.get("max_results") or 6)))
                url = f"https://cn.bing.com/search?q={quote(query)}"
                req = urllib.request.Request(url, headers={
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
                    "Accept-Language": "zh-CN,zh;q=0.9",
                })
                ctx = ssl._create_unverified_context()
                body = urllib.request.urlopen(req, timeout=10, context=ctx).read().decode("utf-8", "ignore")
                blocks = re.findall(r'<li class="b_algo"[^>]*>(.*?)</li>', body, re.S)
                results = []
                for b in blocks:
                    m = re.search(r'<h2[^>]*><a[^>]*href="([^"]+)"[^>]*>(.*?)</a></h2>', b, re.S)
                    if not m:
                        continue
                    p = re.search(r"<p[^>]*>(.*?)</p>", b, re.S)
                    results.append({
                        "title": _html.unescape(re.sub(r"<[^>]+>", "", m.group(2))).strip(),
                        "snippet": (_html.unescape(re.sub(r"<[^>]+>", "", p.group(1))).strip()[:260] if p else ""),
                        "url": _html.unescape(m.group(1)),
                    })
                    if len(results) >= limit:
                        break
                return json.dumps({"query": query, "count": len(results), "results": results}, ensure_ascii=False)

            if name == "fetch_webpage":
                target_url = str(args.get("url") or "").strip()
                parsed = urlparse(target_url)
                if parsed.scheme not in ("http", "https"):
                    return json.dumps({"error": "仅支持 http/https 链接"}, ensure_ascii=False)
                req = urllib.request.Request(target_url, headers={
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
                    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
                })
                try:
                    raw = self.host["build_opener"]("").open(req, timeout=12).read(250000).decode("utf-8", "ignore")
                except Exception:
                    px = self.host["get_proxy"]()
                    if px:
                        raw = self.host["build_opener"](px).open(req, timeout=12).read(250000).decode("utf-8", "ignore")
                    else:
                        raise
                raw = re.sub(r"<(script|style|noscript|svg|header|footer|nav)[^>]*>.*?</\1>", " ", raw, flags=re.S | re.I)
                text = _html.unescape(re.sub(r"<[^>]+>", " ", raw))
                text = re.sub(r"\s+", " ", text).strip()
                return json.dumps({"url": target_url, "content": text[:5000]}, ensure_ascii=False)

            if name == "wake_on_lan":
                import fun_features
                dev = str(args.get("device") or "").strip()
                mac = str(args.get("mac") or "").strip()
                if not dev and not mac:
                    devs = fun_features.list_wol_devices(self.base_dir)
                    if not devs:
                        return json.dumps({"error": "尚未保存任何 WOL 设备，请先在设置中添电脑 MAC 地址"}, ensure_ascii=False)
                    dev = devs[0]["id"]
                lan_ip = self.host["get_nas_status"]().get("ip", "")
                res = fun_features.wake_wol_device(self.base_dir, dev_id=dev, mac=mac, lan_ip=lan_ip)
                self.append_history(f"远程唤醒设备：{res.get('name')} ({res.get('mac')})")
                return json.dumps(res, ensure_ascii=False)

            if name == "ytdlp_download":
                import fun_features
                url = str(args.get("url") or "").strip()
                mode = str(args.get("mode") or "video").strip()
                px = self.host["get_proxy"]()
                task = fun_features.start_ytdlp_download(self.nas_root, url, mode=mode, proxy_url=px, base_dir=self.base_dir, default_proxy=px)
                self.append_history(f"提交 yt-dlp 下载 ({mode})：{url[:60]}")
                return json.dumps({"ok": True, "task_id": task["id"], "output_dir": task["output_dir"], "status": task["status"]}, ensure_ascii=False)

            if name == "add_bill_records":
                import life_tools
                items = args.get("items") or []
                res = life_tools.add_bill_records(self.base_dir, items, source="ai")
                summary = life_tools.get_bills_summary(self.base_dir)
                self.append_history(f"AI 自动记账 {res['count']} 笔")
                return json.dumps({
                    "ok": True,
                    "added_count": res["count"],
                    "added": res["added"],
                    "month": summary["month"],
                    "month_expense": summary["total_expense"],
                    "month_income": summary["total_income"],
                    "budget": summary["budget"],
                    "budget_pct": summary["budget_pct"],
                }, ensure_ascii=False)

            if name == "query_bills_summary":
                import life_tools
                month = str(args.get("month") or "").strip()
                summary = life_tools.get_bills_summary(self.base_dir, month=month)
                summary["records"] = summary["records"][:30]
                return json.dumps(summary, ensure_ascii=False)

            if name == "pc_remote_control":
                import life_tools
                tp = str(args.get("type") or "status").strip().lower()
                if tp == "status":
                    return json.dumps(life_tools.get_pc_status(self.base_dir), ensure_ascii=False)
                lan_ip = self.host["get_nas_status"]().get("ip", "")
                res = life_tools.pc_remote_action(self.base_dir, tp, args, lan_ip=lan_ip)
                self.append_history(f"AI 远程控电脑：{tp} {args.get('action', '')}")
                return json.dumps(res, ensure_ascii=False)

            if name == "run_shell":
                if not enable_shell:
                    return json.dumps({"error": "Shell 工具未开启，请在 API 设置中勾选「允许 Shell 工具」"}, ensure_ascii=False)
                cmd = str(args.get("command") or "").strip()
                blocked = ("rm -rf /", "mkfs", "dd if=", ":(){", "shutdown", "reboot")
                if any(b in cmd.lower() for b in blocked):
                    return json.dumps({"error": "拦截高危命令"}, ensure_ascii=False)
                proc = subprocess.run(cmd, shell=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=15)
                out = proc.stdout.decode("utf-8", "replace")[:4000]
                return json.dumps({"exit_code": proc.returncode, "output": out}, ensure_ascii=False)

            return json.dumps({"error": f"未知工具：{name}"}, ensure_ascii=False)
        except Exception as e:
            return json.dumps({"error": str(e)}, ensure_ascii=False)

    # ---------------- Context Assembly & AgentLoop ----------------
    def _assemble_system_prompt(self, cfg: dict) -> str:
        parts = [cfg.get("system_prompt") or ""]
        mem = self.read_memory()["memory"].strip()
        if mem:
            parts.append(f"\n\n=== 长期记忆 (MEMORY.md) ===\n{mem[:4000]}")
        enabled_skills = [s for s in self.list_skills() if s.get("enabled")]
        if enabled_skills:
            sk_txt = "\n\n".join(s["content"].strip()[:1200] for s in enabled_skills[:8])
            parts.append(f"\n\n=== 已启用的技能 (Skills) ===\n{sk_txt}")
        parts.append(
            "\n\n=== 账单自动整理能力 ===\n"
            "当用户发送任何消费/收入流水、账单文本、或要求记账/查账时，请主动调用 add_bill_records 工具整理入账"
            "（支持一次批量传入多条记录，并根据当前本地时间换算今天/昨天/前天等日期），"
            "完成后清晰列出已入账明细和本月累计支出/预算进度。"
        )
        parts.append(f"\n\n当前本地时间：{time.strftime('%Y-%m-%d %H:%M:%S', time.localtime())}")
        return "\n".join(parts)

    def chat(self, session_id: str, user_msg: str, model_override: str = "") -> dict:
        cfg = self.load_config()
        model = (model_override or cfg.get("model") or "gpt-6.2-sol").strip()
        enable_tools = bool(cfg.get("enable_tools", True))
        enable_shell = bool(cfg.get("enable_shell", False))

        with AGENT_LOCK:
            sessions = self._load_json(self.sessions_path, [])
            sess = next((s for s in sessions if s.get("id") == session_id), None)
            history_msgs = list(sess.get("messages") or []) if sess else []

        api_msgs = [{"role": "system", "content": self._assemble_system_prompt(cfg)}]
        for m in history_msgs[-18:]:
            if m.get("role") in ("user", "assistant") and m.get("content"):
                api_msgs.append({"role": m["role"], "content": m["content"]})
        api_msgs.append({"role": "user", "content": user_msg})

        tools_spec = self.get_tools_spec(enable_shell=enable_shell) if enable_tools else []
        tool_trace = []
        final_reply = ""
        max_rounds = 6

        for _round in range(max_rounds):
            payload = {"model": model, "messages": api_msgs}
            if tools_spec:
                payload["tools"] = tools_spec
                payload["tool_choice"] = "auto"
            resp = self.http_request("POST", "/chat/completions", payload, cfg=cfg, timeout=90)
            choices = resp.get("choices") or []
            if not choices:
                raise RuntimeError("模型未返回有效回复")
            msg = choices[0].get("message") or {}
            tcalls = msg.get("tool_calls") or []
            if tcalls and enable_tools:
                api_msgs.append(msg)
                for tc in tcalls:
                    fn = tc.get("function") or {}
                    fname = fn.get("name") or ""
                    raw_args = fn.get("arguments") or "{}"
                    try:
                        parsed_args = json.loads(raw_args) if isinstance(raw_args, str) else (raw_args or {})
                    except Exception:
                        parsed_args = {}
                    result_str = self.execute_tool(fname, parsed_args, enable_shell=enable_shell)
                    tool_trace.append({"name": fname, "args": parsed_args, "result": result_str[:500]})
                    api_msgs.append({
                        "role": "tool",
                        "tool_call_id": tc.get("id") or f"call_{_round}",
                        "name": fname,
                        "content": result_str[:3200],
                    })
                continue
            final_reply = str(msg.get("content") or msg.get("reasoning_content") or "").strip()
            break

        # Guaranteed final synthesis turn if the model kept calling tools until max_rounds or returned empty content
        if not final_reply and tool_trace:
            api_msgs.append({
                "role": "user",
                "content": "工具调用已结束，请不要再调用工具，直接根据上面已获取到的工具结果，清晰完整地总结并回答我的问题。",
            })
            resp = self.http_request("POST", "/chat/completions", {"model": model, "messages": api_msgs}, cfg=cfg, timeout=90)
            choices = resp.get("choices") or []
            if choices:
                msg = choices[0].get("message") or {}
                final_reply = str(msg.get("content") or msg.get("reasoning_content") or "").strip()

        if not final_reply:
            final_reply = "（模型未返回文本内容）"

        now = int(time.time())
        with AGENT_LOCK:
            sessions = self._load_json(self.sessions_path, [])
            sess = next((s for s in sessions if s.get("id") == session_id), None)
            if not sess:
                sess = {
                    "id": session_id or f"s_{now}",
                    "title": user_msg[:24] or "新对话",
                    "created": now,
                    "updated": now,
                    "messages": [],
                }
                sessions.insert(0, sess)
            if not sess.get("messages"):
                sess["title"] = user_msg[:24] or "新对话"
            sess["messages"].append({"role": "user", "content": user_msg, "ts": now})
            sess["messages"].append({
                "role": "assistant",
                "content": final_reply,
                "tools": tool_trace,
                "model": model,
                "ts": now,
            })
            sess["messages"] = sess["messages"][-60:]
            sess["updated"] = now
            sessions.sort(key=lambda x: x.get("updated", 0), reverse=True)
            self._save_json(self.sessions_path, sessions[:20])

        return {"session": sess, "reply": final_reply, "tools": tool_trace, "model": model}

    def _stream_completion(self, payload: dict, cfg: dict, timeout: int = 90):
        api_key = (cfg.get("api_key") or "").strip()
        if not api_key:
            raise RuntimeError("尚未配置 API Key，请点击右上角「AI 设置」填写")
        url = self.normalize_base(cfg.get("base_url", "")) + "/chat/completions"
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
            "User-Agent": "NovaNAS-NanoAgent/2.0",
        }
        proxy_url = self.host["get_proxy"]() if cfg.get("use_proxy") else ""
        opener = self.host["build_opener"](proxy_url)
        p = dict(payload)
        p["stream"] = True
        data = json.dumps(p, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(url, data=data, headers=headers, method="POST")

        content_parts = []
        tc_map = {}
        try:
            with opener.open(req, timeout=timeout) as resp:
                for raw_line in resp:
                    line = raw_line.decode("utf-8", errors="replace").strip()
                    if not line or not line.startswith("data:"):
                        continue
                    data_str = line[5:].strip()
                    if data_str == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data_str)
                    except Exception:
                        continue
                    choices = chunk.get("choices") or []
                    if not choices:
                        continue
                    delta = choices[0].get("delta") or {}
                    txt = delta.get("content")
                    if txt:
                        content_parts.append(txt)
                        yield ("delta", txt)
                    for tc in (delta.get("tool_calls") or []):
                        idx = int(tc.get("index", 0))
                        entry = tc_map.setdefault(idx, {
                            "id": tc.get("id") or f"call_{idx}",
                            "type": "function",
                            "function": {"name": "", "arguments": ""},
                        })
                        if tc.get("id"):
                            entry["id"] = tc["id"]
                        fn = tc.get("function") or {}
                        if fn.get("name"):
                            entry["function"]["name"] += fn["name"]
                        if fn.get("arguments"):
                            entry["function"]["arguments"] += fn["arguments"]
        except urllib.error.HTTPError as e:
            err_body = ""
            try:
                err_body = e.read().decode("utf-8", errors="replace")[:400]
            except Exception:
                pass
            raise RuntimeError(f"API HTTP {e.code}: {err_body or e.reason}")

        tcalls = [tc_map[k] for k in sorted(tc_map.keys())]
        yield ("end", {"content": "".join(content_parts), "tool_calls": tcalls})

    def chat_stream(self, session_id: str, user_msg: str, model_override: str = ""):
        cfg = self.load_config()
        model = (model_override or cfg.get("model") or "gpt-6.2-sol").strip()
        enable_tools = bool(cfg.get("enable_tools", True))
        enable_shell = bool(cfg.get("enable_shell", False))

        with AGENT_LOCK:
            sessions = self._load_json(self.sessions_path, [])
            sess = next((s for s in sessions if s.get("id") == session_id), None)
            history_msgs = list(sess.get("messages") or []) if sess else []

        api_msgs = [{"role": "system", "content": self._assemble_system_prompt(cfg)}]
        for m in history_msgs[-18:]:
            if m.get("role") in ("user", "assistant") and m.get("content"):
                api_msgs.append({"role": m["role"], "content": m["content"]})
        api_msgs.append({"role": "user", "content": user_msg})

        tools_spec = self.get_tools_spec(enable_shell=enable_shell) if enable_tools else []
        tool_trace = []
        final_parts = []
        max_rounds = 6

        for _round in range(max_rounds):
            payload = {"model": model, "messages": api_msgs}
            if tools_spec:
                payload["tools"] = tools_spec
                payload["tool_choice"] = "auto"

            round_content = ""
            round_tcalls = []
            for kind, val in self._stream_completion(payload, cfg=cfg, timeout=90):
                if kind == "delta":
                    final_parts.append(val)
                    yield {"type": "delta", "text": val}
                elif kind == "end":
                    round_content = val.get("content") or ""
                    round_tcalls = val.get("tool_calls") or []

            if round_tcalls and enable_tools:
                api_msgs.append({
                    "role": "assistant",
                    "content": round_content or None,
                    "tool_calls": round_tcalls,
                })
                for tc in round_tcalls:
                    fn = tc.get("function") or {}
                    fname = fn.get("name") or ""
                    raw_args = fn.get("arguments") or "{}"
                    try:
                        parsed_args = json.loads(raw_args) if isinstance(raw_args, str) else (raw_args or {})
                    except Exception:
                        parsed_args = {}
                    result_str = self.execute_tool(fname, parsed_args, enable_shell=enable_shell)
                    tool_trace.append({"name": fname, "args": parsed_args, "result": result_str[:500]})
                    api_msgs.append({
                        "role": "tool",
                        "tool_call_id": tc.get("id") or f"call_{_round}",
                        "name": fname,
                        "content": result_str[:3200],
                    })
                continue
            break

        final_reply = "".join(final_parts).strip()
        if not final_reply and tool_trace:
            api_msgs.append({
                "role": "user",
                "content": "工具调用已结束，请不要再调用工具，直接根据上面已获取到的工具结果，清晰完整地总结并回答我的问题。",
            })
            for kind, val in self._stream_completion({"model": model, "messages": api_msgs}, cfg=cfg, timeout=90):
                if kind == "delta":
                    final_parts.append(val)
                    yield {"type": "delta", "text": val}
            final_reply = "".join(final_parts).strip()

        if not final_reply:
            final_reply = "（模型未返回文本内容）"
            yield {"type": "delta", "text": final_reply}

        now = int(time.time())
        with AGENT_LOCK:
            sessions = self._load_json(self.sessions_path, [])
            sess = next((s for s in sessions if s.get("id") == session_id), None)
            if not sess:
                sess = {
                    "id": session_id or f"s_{now}",
                    "title": user_msg[:24] or "新对话",
                    "created": now,
                    "updated": now,
                    "messages": [],
                }
                sessions.insert(0, sess)
            if not sess.get("messages"):
                sess["title"] = user_msg[:24] or "新对话"
            sess["messages"].append({"role": "user", "content": user_msg, "ts": now})
            sess["messages"].append({
                "role": "assistant",
                "content": final_reply,
                "tools": tool_trace,
                "model": model,
                "ts": now,
            })
            sess["messages"] = sess["messages"][-60:]
            sess["updated"] = now
            sessions.sort(key=lambda x: x.get("updated", 0), reverse=True)
            self._save_json(self.sessions_path, sessions[:20])

        yield {"type": "done", "session": sess, "reply": final_reply, "model": model}
