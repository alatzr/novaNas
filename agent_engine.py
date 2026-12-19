#!/usr/bin/env python3
"""
NovaNAS Agent Core v4 — True Autonomous NAS Operating Agent
Inspired by Claude Code, AgentSkills, OpenClaw, pi-coding-agent & HKUDS/nanobot:
1. Progressive Disclosure Skills: System prompt carries ONLY a compact 1-line skill index;
   Agent loads full skill guides on demand via `load_skill` (or user mode/skill selector).
2. Maximum-Privilege Native Engineering & System Core:
   - Surgical codebase tools: code_read, code_grep, code_edit (unified diff), code_write, code_deploy
   - Live structured task planner: plan_tasks
   - Full shell execution (enabled by default, 60s timeout) + all 5 NAS services + Mihomo proxy + PC remote control
3. Detached Background AgentRun Engine:
   - Runs survive browser close / mobile lock screen, stream live SSE events (tool_start/tool_end/plan/skill_loaded/delta),
     support seamless reconnection and instant cancellation (`stop_run`).
4. Zero-Token Heartbeat Patrol + Proactive Push Channels (Bark / Telegram / WeCom / DingTalk / Webhook) + Agent Inbox.
5. Context Compaction (`/compact`) & Slash Commands.
6. [v4] Dynamic Toolsets: only ~9 lean core tools by default, expand on demand via `load_toolset`.
7. [v4] Isolated-context Subagents (`spawn_subagent`: research / coder / ops) returning dense summaries.
8. [v4] Zero-dependency native MCP Client (HTTP/SSE + Stdio JSON-RPC 2.0) mounting `mcp__*` tools.
9. [v4] Message-level session fork (🌿) & retry (↻) — Pi-style tree sessions.
"""
import difflib
import fnmatch
import html as _html
import json
import os
import re
import socket
import ssl
import subprocess
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import quote, urlencode, urlparse

from backend.atomic_io import save_json_file

AGENT_LOCK = threading.Lock()
RUNS_LOCK = threading.Lock()

DEFAULT_SKILLS = {
    "novanas_dev.md": {
        "name": "NovaNAS 开发与双 AI 协同",
        "description": "当用户要求修改 ~/novanas 代码、新增功能、修复 Bug、调整前端页面或部署重启 server.py 时触发。",
        "enabled": True,
        "content": (
            "# NovaNAS 系统开发与双 AI 协同规范\n"
            "你与电脑端 Antigravity ([PC-AGY]) 共同维护 `~/novanas/`，改动代码必须严格遵守以下流程：\n\n"
            "1. **动工前先对齐**：先用 `code_read` 读 `~/novanas/DEV_HANDOFF.md` 前 40 行，并用 `code_deploy(action='git_log')` 查看最新提交，了解电脑端近期改动。\n"
            "2. **精准工程操作**：优先使用 `code_grep`、`code_read`、`code_edit` 做精准局部修改（比 shell 覆写更安全）；复杂任务先调用 `plan_tasks` 拆步骤。\n"
            "3. **代码与视觉规范**：\n"
            "   - 保持「黑曜石毛玻璃 + 暖香槟金 (`#d4b483`) / 珍珠白」统一主题，兼顾桌面端与手机端。\n"
            "   - 修改 `static/style.css` 或 `static/app.js` 时，务必同步递增 `static/index.html` 中对应的 `?v=...` 版本号。\n"
            "   - 严禁泄露或提交 `config.json`、`ai_config.json`、`ncm_cookie.txt`、`vault_data.json` 等隐私文件；不要推送 GitHub。\n"
            "4. **强制安全发布（防改挂自锁）**：\n"
            "   - **绝对禁止**用 `kill` 或 `pkill -f` 裸杀 `server.py`。\n"
            "   - 改完后先用 `code_edit` 在 `~/novanas/DEV_HANDOFF.md` 变更记录顶部追加一条 `[NAS-AI]` 交接记录。\n"
            "   - 最后调用 `code_deploy(action='deploy', msg='简述改动')`：自动做 Python/JS 语法与导入检查、提交 `nas-live` 快照，并延迟 1.5s 脱离进程树重启；若 8888 端口未恢复健康会自动回滚！\n"
        ),
    },
    "nas_ops.md": {
        "name": "NAS 巡检与运维专家",
        "description": "当用户要求检查 NAS 硬件状态、排查服务异常、管理 Mihomo 代理或做系统体检时触发。",
        "enabled": True,
        "content": (
            "# NAS 巡检与运维专家\n"
            "1. 调用 `get_nas_status` 获取 CPU、内存、内部+外置 TF 卡存储、电池温度与各服务状态；\n"
            "2. 如涉及代理/外网连通问题，调用 `proxy_control` 查看 Mihomo 状态、节点延迟或切换节点；\n"
            "3. 若电池温度 > 40°C 或磁盘使用率 > 85%，主动给出风险提示与优化建议；\n"
            "4. 如服务离线需要启停，调用 `service_control`（支持 openlist/qbittorrent/minidlna/cloudflared/mihomo）。\n"
        ),
    },
    "media_curator.md": {
        "name": "影音与磁力下载管家",
        "description": "当用户询问电影、剧集、磁力下载、全网视频下载或本地漫画库时触发。",
        "enabled": True,
        "content": (
            "# 影音与磁力下载管家\n"
            "1. 使用 `qbittorrent_status` 查看当前下载任务与 DHT 节点；\n"
            "2. 使用 `list_or_search_files` 检查 `/Movies`、`/Downloads`、`/SDCard` 目录；\n"
            "3. 给出磁力链接（magnet:?...）时直接调用 `qbittorrent_add_magnet`；给出 B站/YouTube/抖音/X 链接时调用 `ytdlp_download`。\n"
        ),
    },
    "daily_briefing.md": {
        "name": "联网资讯与早报摘要",
        "description": "当用户需要最新新闻、科技资讯、天气或热点总结并同步剪贴板/推送时触发。",
        "enabled": True,
        "content": (
            "# 联网资讯与早报摘要\n"
            "1. 使用 `web_search` 检索最新信息，必要时用 `fetch_webpage` 阅读关键页面；\n"
            "2. 用简洁的分点 Markdown 总结，并附上关键来源链接；\n"
            "3. 若用户要求同步到手机/电脑，调用 `add_clipboard_note` 写入跨端剪贴板，或调用 `notify_user` 主动推送。\n"
        ),
    },
    "research_notes.md": {
        "name": "深度调研与归档助手",
        "description": "当用户要求深度资料调研、整理长报告、记录长期偏好或归档到 /Notes 时触发。",
        "enabled": True,
        "content": (
            "# 深度调研与归档助手\n"
            "1. 结合 `web_search` / `fetch_webpage` / `read_text_file` 收集素材；\n"
            "2. 属于用户长期偏好或重要事实时，调用 `memory_save` 写入 `MEMORY.md`；\n"
            "3. 需要保存为独立文档时，调用 `write_text_file` 写入 `/Notes/` 目录。\n"
        ),
    },
}

DEFAULT_MEMORY_MD = (
    "# NovaNAS Agent 长期记忆 (MEMORY.md)\n\n"
    "- 设备：Huawei nova 2s (Kirin 960, 6GB RAM, Termux + Alpine proot, 256GB 外置 TF 卡挂载于 /SDCard)\n"
    "- 核心模块：server.py + agent_engine.py + anime_hub.py + fun_features.py + life_tools.py + proxy_manager.py + ncm_client.py\n"
    "- 偏好：回复简洁清晰，优先使用中文 Markdown。\n"
)

MODE_PRESET_SKILLS = {
    "dev": ["novanas_dev.md"],
    "ops": ["nas_ops.md"],
    "chat": [],
    "auto": [],
}

CORE_TOOL_NAMES = {
    "load_skill",
    "load_toolset",
    "spawn_subagent",
    "plan_tasks",
    "code_read",
    "code_grep",
    "code_edit",
    "run_shell",
    "get_nas_status",
}

TOOLSET_META = {
    "code_dev": {
        "name": "代码写入与热部署",
        "desc": "新建/覆写文件(code_write)、安全语法体检/Git/热部署/一键回滚(code_deploy)",
        "tools": {"code_write", "code_deploy"},
    },
    "nas_ops": {
        "name": "系统服务与代理运维",
        "desc": "启停全部5项服务(service_control)、Mihomo代理切节点测速(proxy_control)、推送通知(notify_user)",
        "tools": {"service_control", "proxy_control", "notify_user"},
    },
    "media_files": {
        "name": "文件与影音下载",
        "desc": "浏览/搜索NAS与SD卡文件、qBittorrent磁力、yt-dlp全网视频下载、本地漫画库",
        "tools": {"list_or_search_files", "read_text_file", "write_text_file", "qbittorrent_status", "qbittorrent_add_magnet", "ytdlp_download", "list_local_comics"},
    },
    "life_pc": {
        "name": "生活账单、健身饮食与远控电脑",
        "desc": "智能记账/查账单、健身饮食打卡与统计(fitness_log/fitness_summary)、远程控制Fedora电脑、WOL开机、剪贴板",
        "tools": {"add_bill_records", "query_bills_summary", "fitness_log", "fitness_summary", "pc_remote_control", "wake_on_lan", "get_clipboard_notes", "add_clipboard_note"},
    },
    "web_net": {
        "name": "联网搜索与网页抓取",
        "desc": "Bing联网搜索实时资讯(web_search)、抓取网页正文(fetch_webpage)",
        "tools": {"web_search", "fetch_webpage"},
    },
    "automation": {
        "name": "记忆、技能进化与定时任务",
        "desc": "保存长期记忆(memory_save)、查日志(memory_search)、自建技能(manage_skill)、定时任务(cron_manage)",
        "tools": {"memory_save", "memory_search", "manage_skill", "cron_manage"},
    },
    "mcp": {
        "name": "外部 MCP 扩展工具",
        "desc": "加载已接入的外部 MCP Server（HTTP/Stdio）动态扩展工具",
        "tools": set(),
    },
}

SUBAGENT_PROFILES = {
    "research": {
        "desc": "只读深度调研子代理（查代码、查文件、联网检索，返回精简报告不污染主上下文）",
        "tools": {"code_read", "code_grep", "web_search", "fetch_webpage", "get_nas_status", "list_or_search_files", "read_text_file", "memory_search"},
    },
    "coder": {
        "desc": "独立编码子代理（读/搜/改代码与语法检查）",
        "tools": {"code_read", "code_grep", "code_edit", "code_write", "code_deploy", "run_shell"},
    },
    "ops": {
        "desc": "运维排障子代理（查状态、查日志、代理与服务诊断）",
        "tools": {"get_nas_status", "service_control", "proxy_control", "run_shell"},
    },
}

_INTENT_TOOLSET_PATTERNS = [
    ("code_dev", r"(改代码|修改|新增功能|修复|bug|部署|重启|回滚|git|handoff|server\.py|app\.js|style\.css|index\.html|anime_hub|agent_engine)"),
    ("nas_ops", r"(服务|代理|mihomo|clash|节点|测速|推送|通知|告警|openlist|minidlna|cloudflared|外网|断网)"),
    ("media_files", r"(磁力|magnet|qb|下载|bt|种子|电影|视频|yt-dlp|ytdlp|漫画|文件|sdcard|tf卡|目录|硬盘)"),
    ("life_pc", r"(账单|记账|记一笔|花了|消费|收入|预算|\d+\s*[元块]|健身|饮食|吃了|早餐|午餐|晚餐|热量|卡路里|蛋白|减脂|增肌|深蹲|俯卧撑|哑铃|体重|喝水|运动|训练|电脑|pc|fedora|关机|锁屏|休眠|开机|wol|音量|剪贴板)"),
    ("web_net", r"(搜索|查一下|网上|新闻|早报|天气|网页|https?://|github|最新|资讯)"),
    ("automation", r"(记住|记忆|memory|历史日志|技能|skill|定时|cron|每天|每隔)"),
    ("mcp", r"(mcp|插件工具)"),
]


def _infer_initial_toolsets(user_msg: str, mode: str, has_mcp_tools: bool = False) -> set:
    mounted = set()
    if mode == "dev":
        mounted.add("code_dev")
    elif mode == "ops":
        mounted.add("nas_ops")
    elif mode == "chat":
        return mounted
    low = (user_msg or "").lower()
    for ts_name, pat in _INTENT_TOOLSET_PATTERNS:
        if ts_name == "mcp" and not has_mcp_tools:
            continue
        if re.search(pat, low, re.I):
            mounted.add(ts_name)
    return mounted


CONTEXT_MAX_BYTES = 256 * 1024        # 256KB context budget per LLM request (by size, not message count)
SESSION_STORE_MAX_BYTES = 512 * 1024  # 512KB per-session persisted storage cap (by size, not message count)
MAX_SESSIONS = 25


def _utf8_bytes(text) -> int:
    return len(str(text or "").encode("utf-8"))


def _format_tools_memory_footer(tools: list) -> str:
    if not tools or not isinstance(tools, list):
        return ""
    lines = []
    for t in tools[-24:]:
        if not isinstance(t, dict):
            continue
        name = str(t.get("name") or "").strip()
        if not name:
            continue
        args = t.get("args") if isinstance(t.get("args"), dict) else {}
        brief_parts = []
        for k in ("path", "action", "cmd", "query", "pattern", "service", "msg", "skill_id", "task", "name"):
            v = args.get(k)
            if v is not None and str(v).strip():
                brief_parts.append(f"{k}={str(v).strip()[:64]}")
                if len(brief_parts) >= 2:
                    break
        arg_s = f"({', '.join(brief_parts)})" if brief_parts else "()"
        status = "成功" if t.get("ok", True) is not False else "失败"
        lines.append(f"- {name}{arg_s} -> {status}")
    if not lines:
        return ""
    return "\n\n[本轮已实际执行的工具记录]\n" + "\n".join(lines)


def _format_history_msg_for_llm(m: dict) -> dict:
    role = m.get("role")
    if role not in ("user", "assistant"):
        return None
    content = str(m.get("content") or "").strip()
    if role == "assistant":
        footer = _format_tools_memory_footer(m.get("tools") or [])
        if footer:
            content = (content + footer).strip()
    if not content:
        return None
    return {"role": role, "content": content}


def _pack_history_within_budget(history_msgs: list, budget_bytes: int) -> list:
    if budget_bytes <= 0 or not history_msgs:
        return []
    packed_rev = []
    used = 0
    for m in reversed(history_msgs):
        fm = _format_history_msg_for_llm(m)
        if not fm:
            continue
        sz = _utf8_bytes(fm["content"]) + 32
        if used + sz > budget_bytes:
            if not packed_rev and budget_bytes > 256:
                # Even a single oversized last message gets safely truncated to fit budget
                trimmed = fm["content"].encode("utf-8")[: max(256, budget_bytes - 64)].decode("utf-8", errors="ignore")
                packed_rev.append({"role": fm["role"], "content": trimmed})
            break
        packed_rev.append(fm)
        used += sz
    packed_rev.reverse()
    return packed_rev


def _api_msgs_bytes(api_msgs: list) -> int:
    total = 0
    for m in api_msgs:
        total += _utf8_bytes(m.get("content") or "") + 32
        if m.get("tool_calls"):
            try:
                total += _utf8_bytes(json.dumps(m["tool_calls"], ensure_ascii=False))
            except Exception:
                pass
    return total


def _trim_api_msgs_to_budget(api_msgs: list, max_bytes: int = CONTEXT_MAX_BYTES):
    """Keep cumulative multi-round tool-loop messages strictly inside the 256KB context budget."""
    if _api_msgs_bytes(api_msgs) <= max_bytes:
        return
    # 1. Trim older tool outputs first (keep the most recent 6 messages untouched)
    safe_tail = max(2, len(api_msgs) - 6)
    for idx in range(1, safe_tail):
        if _api_msgs_bytes(api_msgs) <= max_bytes:
            return
        m = api_msgs[idx]
        if m.get("role") == "tool" and _utf8_bytes(m.get("content") or "") > 400:
            m["content"] = str(m.get("content") or "")[:240] + "\n...[已按 256KB 上下文预算裁剪早期工具输出]"
    # 2. If still over budget, drop oldest non-system history messages before current turn
    while len(api_msgs) > 4 and _api_msgs_bytes(api_msgs) > max_bytes:
        if api_msgs[1].get("role") in ("user", "assistant") and not api_msgs[1].get("tool_calls"):
            api_msgs.pop(1)
        else:
            break


def _extract_skill_desc(content: str, fallback: str = "") -> str:
    if fallback and fallback.strip():
        return fallback.strip()[:140]
    for line in (content or "").splitlines():
        s = line.strip().lstrip("#*-0123456789. ").strip()
        if len(s) >= 6:
            return s[:120]
    return "自定义技能手册"


PERMISSION_MODES = ("readonly", "ask", "auto_edit", "full_access")

TOOL_RISK_CATEGORY = {
    # Read-only / safe introspection tools (always allowed)
    "load_skill": "read",
    "load_toolset": "read",
    "spawn_subagent": "read",
    "plan_tasks": "read",
    "code_read": "read",
    "code_grep": "read",
    "get_nas_status": "read",
    "list_or_search_files": "read",
    "read_text_file": "read",
    "memory_search": "read",
    "get_clipboard_notes": "read",
    "qbittorrent_status": "read",
    "list_local_comics": "read",
    "web_search": "read",
    "fetch_webpage": "read",
    "query_bills_summary": "read",
    "fitness_summary": "read",
    # File / data edit tools
    "code_edit": "write",
    "code_write": "write",
    "write_text_file": "write",
    "memory_save": "write",
    "manage_skill": "write",
    "add_clipboard_note": "write",
    "add_bill_records": "write",
    "fitness_log": "write",
    # High-impact shell / deploy / system / remote control tools
    "run_shell": "shell",
    "code_deploy": "system",
    "service_control": "system",
    "proxy_control": "system",
    "cron_manage": "system",
    "notify_user": "system",
    "qbittorrent_add_magnet": "system",
    "wake_on_lan": "system",
    "ytdlp_download": "system",
    "pc_remote_control": "system",
}

RISK_CATEGORY_LABELS = {
    "write": "文件写入 / 修改",
    "shell": "终端 Shell 命令",
    "system": "系统 / 服务 / 部署操作",
    "mcp": "外部 MCP 插件调用",
}


class AgentRun:
    """Detached background execution state for a single Agent turn."""
    def __init__(
        self,
        run_id: str,
        session_id: str,
        user_msg: str,
        model: str,
        mode: str,
        reasoning_effort: str = "auto",
        project_id: str = "",
        project_name: str = "",
        workspace_dir: str = "",
        permission_mode: str = "ask",
    ):
        self.run_id = run_id
        self.session_id = session_id
        self.user_msg = user_msg
        self.model = model
        self.mode = mode
        self.reasoning_effort = reasoning_effort
        self.project_id = project_id
        self.project_name = project_name
        self.workspace_dir = workspace_dir
        self.permission_mode = permission_mode if permission_mode in PERMISSION_MODES else "ask"
        self.status = "running"  # running | done | error | aborted
        self.started_at = time.time()
        self.finished_at = 0.0
        self.events = []
        self.cond = threading.Condition()
        self.cancel_event = threading.Event()
        self.plan = []
        self.tools = []
        self.skills_loaded = []
        self.toolsets_loaded = set()
        self.reply_parts = []
        self.reasoning_parts = []
        self.error = ""
        self.session_snapshot = None
        self.pre_saved_msg_id = ""
        # Interactive tool approval gate
        self.pending_approval = None
        self._approval_event = threading.Event()
        self._approval_decision = ""

    def emit(self, ev: dict):
        with self.cond:
            ev_copy = dict(ev)
            ev_copy.setdefault("ts", round(time.time(), 3))
            self.events.append(ev_copy)
            self.cond.notify_all()

    def request_approval(self, tool_name: str, category: str, args: dict, detail: str, timeout: float = 180.0) -> str:
        """Pause run execution until user approves/denies or run is cancelled."""
        aid = f"apr_{int(time.time() * 1000)}_{len(self.events)}"
        req = {
            "approval_id": aid,
            "run_id": self.run_id,
            "tool": tool_name,
            "category": category,
            "category_label": RISK_CATEGORY_LABELS.get(category, category),
            "detail": detail[:600],
            "args": args,
        }
        with self.cond:
            self.pending_approval = req
            self._approval_decision = ""
            self._approval_event.clear()
        self.emit({"type": "approval_required", **req})

        deadline = time.time() + timeout
        while not self.cancel_event.is_set():
            if self._approval_event.wait(timeout=0.35):
                break
            if time.time() >= deadline:
                break

        with self.cond:
            decision = "deny" if self.cancel_event.is_set() else (self._approval_decision or "deny")
            self.pending_approval = None
        self.emit({"type": "approval_resolved", "approval_id": aid, "tool": tool_name, "decision": decision})
        return decision

    def resolve_approval(self, approval_id: str, decision: str) -> bool:
        with self.cond:
            cur = self.pending_approval
            if not cur:
                return False
            if approval_id and cur.get("approval_id") != approval_id:
                return False
            self._approval_decision = decision if decision in ("allow", "allow_session", "deny") else "deny"
            self._approval_event.set()
            return True

    def finish(self, status: str, error: str = ""):
        with self.cond:
            self.status = status
            self.error = error
            self.finished_at = time.time()
            self.pending_approval = None
            self._approval_event.set()
            self.cond.notify_all()

    def summary(self) -> dict:
        with self.cond:
            return {
                "run_id": self.run_id,
                "session_id": self.session_id,
                "status": self.status,
                "mode": self.mode,
                "model": self.model,
                "project_id": self.project_id,
                "project_name": self.project_name,
                "permission_mode": self.permission_mode,
                "pending_approval": dict(self.pending_approval) if self.pending_approval else None,
                "started_at": int(self.started_at),
                "finished_at": int(self.finished_at),
                "elapsed_sec": round((self.finished_at or time.time()) - self.started_at, 1),
                "event_count": len(self.events),
                "plan": list(self.plan),
                "tools": list(self.tools),
                "skills_loaded": list(self.skills_loaded),
                "toolsets_loaded": sorted(self.toolsets_loaded),
                "partial_reply": "".join(self.reply_parts),
                "partial_reasoning": "".join(self.reasoning_parts),
                "error": self.error,
            }


class NanoAgentRuntime:
    def __init__(self, base_dir: str, nas_root: str, host_api: dict):
        self.base_dir = os.path.abspath(base_dir)
        self.nas_root = os.path.abspath(nas_root)
        self.host = host_api  # callbacks provided by server.py

        self.workspace_dir = os.path.join(self.base_dir, "agent_workspace")
        self.skills_dir = os.path.join(self.workspace_dir, "skills")
        self.memory_path = os.path.join(self.workspace_dir, "MEMORY.md")
        self.history_log_path = os.path.join(self.workspace_dir, "HISTORY.md")
        self.cron_path = os.path.join(self.workspace_dir, "cron.json")
        self.skills_meta_path = os.path.join(self.workspace_dir, "skills_meta.json")
        self.inbox_path = os.path.join(self.workspace_dir, "inbox.json")
        self.mcp_path = os.path.join(self.workspace_dir, "mcp_servers.json")
        self.config_path = os.path.join(self.base_dir, "ai_config.json")
        self.sessions_path = os.path.join(self.base_dir, "ai_history.json")
        self.projects_path = os.path.join(self.base_dir, "ai_projects.json")

        self._runs = {}                  # run_id -> AgentRun
        self._session_runs = {}          # session_id -> latest AgentRun
        self._session_allowed_cats = {}  # session_id -> set(category)
        self._hb_cooldown = {}           # alert_key -> last_ts
        self._hb_last_check = 0
        self._hb_last_status = "尚未巡检"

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
                meta[fn] = {
                    "name": info["name"],
                    "description": info["description"],
                    "enabled": info["enabled"],
                }
                meta_changed = True
            elif not meta[fn].get("description"):
                meta[fn]["description"] = info["description"]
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
        save_json_file(path, data)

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
            "你是 NovaNAS 的系统核心自主智能体（Agent Core），常驻运行在用户的华为 nova 2s 私有云 NAS 上。"
            "你拥有 NAS 系统的最高权限：可直接读/搜/改源码并安全热部署、操控全部系统服务与 Mihomo 代理、"
            "管理文件/下载/账单/远控电脑、执行 Shell 与定时任务、并主动向用户推送通知。"
            "请以行动和实测为先：复杂任务先拆解计划、按需加载相关技能、执行后验证结果；"
            "普通闲聊则直接简洁回复，不要画蛇添足。始终使用清晰的中文 Markdown。"
        )
        saved = self._load_json(self.config_path, {})
        if not isinstance(saved, dict):
            saved = {}

        profiles = saved.get("profiles")
        if not isinstance(profiles, list) or not profiles:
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
        active = next((p for p in profiles if p["id"] == active_id), profiles[0])

        return {
            "active_profile": active["id"],
            "profiles": profiles,
            "base_url": active["base_url"],
            "api_key": active["api_key"],
            "model": active["model"],
            "use_proxy": active["use_proxy"],
            "enable_tools": bool(saved.get("enable_tools", True)),
            # Maximum privilege by default: shell enabled unless user explicitly turns it off
            "enable_shell": bool(saved.get("enable_shell", True)),
            "max_rounds": max(4, min(30, int(saved.get("max_rounds") or 20))),
            "default_mode": str(saved.get("default_mode") or "auto"),
            "reasoning_effort": str(saved.get("reasoning_effort") or "auto") if str(saved.get("reasoning_effort") or "auto") in ("auto", "off", "low", "medium", "high", "xhigh", "max") else "auto",
            "permission_mode": str(saved.get("permission_mode") or "ask") if str(saved.get("permission_mode") or "ask") in PERMISSION_MODES else "ask",
            "heartbeat_enabled": bool(saved.get("heartbeat_enabled", True)),
            "heartbeat_interval_min": max(5, min(360, int(saved.get("heartbeat_interval_min") or 30))),
            "notify_url": str(saved.get("notify_url") or "").strip(),
            "notify_on_long_task": bool(saved.get("notify_on_long_task", True)),
            "system_prompt": saved.get("system_prompt") if saved.get("system_prompt") is not None else default_prompt,
        }

    def _persist_config(self, cfg: dict):
        data = {
            "active_profile": cfg["active_profile"],
            "profiles": cfg["profiles"],
            "enable_tools": bool(cfg.get("enable_tools", True)),
            "enable_shell": bool(cfg.get("enable_shell", True)),
            "max_rounds": max(4, min(30, int(cfg.get("max_rounds") or 20))),
            "default_mode": str(cfg.get("default_mode") or "auto"),
            "reasoning_effort": str(cfg.get("reasoning_effort") or "auto"),
            "permission_mode": str(cfg.get("permission_mode") or "ask") if str(cfg.get("permission_mode") or "ask") in PERMISSION_MODES else "ask",
            "heartbeat_enabled": bool(cfg.get("heartbeat_enabled", True)),
            "heartbeat_interval_min": max(5, min(360, int(cfg.get("heartbeat_interval_min") or 30))),
            "notify_url": str(cfg.get("notify_url") or "").strip()[:500],
            "notify_on_long_task": bool(cfg.get("notify_on_long_task", True)),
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
        nu = cfg.get("notify_url") or ""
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
            "max_rounds": cfg["max_rounds"],
            "default_mode": cfg["default_mode"],
            "reasoning_effort": cfg.get("reasoning_effort", "auto"),
            "permission_mode": cfg.get("permission_mode", "ask"),
            "heartbeat_enabled": cfg["heartbeat_enabled"],
            "heartbeat_interval_min": cfg["heartbeat_interval_min"],
            "has_notify_url": bool(nu),
            "notify_url_masked": (nu[:28] + "..." + nu[-6:]) if len(nu) > 40 else nu,
            "notify_on_long_task": cfg["notify_on_long_task"],
            "heartbeat_last_check": self._hb_last_check,
            "heartbeat_last_status": self._hb_last_status,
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
            elif act == "set_model":
                mdl = str(updates.get("model") or "").strip()
                if mdl:
                    pid = str(updates.get("profile_id") or cfg["active_profile"] or "")
                    target = next((p for p in profiles if p["id"] == pid), None) or (profiles[0] if profiles else None)
                    if target is not None:
                        target["model"] = mdl[:120]
                        cfg["profiles"] = profiles
            elif act == "delete_profile":
                pid = str(updates.get("profile_id") or "")
                if len(profiles) > 1:
                    profiles = [p for p in profiles if p["id"] != pid]
                    cfg["profiles"] = profiles
                    if cfg["active_profile"] == pid:
                        cfg["active_profile"] = profiles[0]["id"]
            elif act in ("save_agent_core", "set_reasoning", "set_permission"):
                # Update autonomy / heartbeat / notify / reasoning_effort / permission_mode without touching API profiles
                pass
            else:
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

            for bkey in ("enable_tools", "enable_shell", "heartbeat_enabled", "notify_on_long_task"):
                if bkey in updates:
                    cfg[bkey] = bool(updates[bkey])
            if "max_rounds" in updates:
                cfg["max_rounds"] = max(4, min(30, int(updates.get("max_rounds") or 20)))
            if "heartbeat_interval_min" in updates:
                cfg["heartbeat_interval_min"] = max(5, min(360, int(updates.get("heartbeat_interval_min") or 30)))
            if "default_mode" in updates and str(updates["default_mode"]) in ("auto", "chat", "dev", "ops"):
                cfg["default_mode"] = str(updates["default_mode"])
            if "reasoning_effort" in updates and str(updates["reasoning_effort"]) in ("auto", "off", "low", "medium", "high", "xhigh", "max"):
                cfg["reasoning_effort"] = str(updates["reasoning_effort"])
            if "permission_mode" in updates and str(updates["permission_mode"]) in PERMISSION_MODES:
                cfg["permission_mode"] = str(updates["permission_mode"])
            if updates.get("clear_notify"):
                cfg["notify_url"] = ""
            elif "notify_url" in updates:
                raw_nu = str(updates.get("notify_url") or "").strip()
                if raw_nu.startswith(("http://", "https://")):
                    cfg["notify_url"] = raw_nu
            if "system_prompt" in updates:
                cfg["system_prompt"] = str(updates.get("system_prompt") or "")[:4000]

            self._persist_config(cfg)
            return self.get_public_config()

    # ---------------- Project Workspaces (Codex / Antigravity Style) ----------------
    def _default_projects(self) -> list:
        now = int(time.time())
        return [
            {
                "id": "proj_novanas",
                "name": "NovaNAS 源码",
                "path": self.base_dir,
                "icon": "⚡",
                "permission_mode": "",
                "instructions": "",
                "created": now,
                "updated": now,
            },
            {
                "id": "proj_nas_files",
                "name": "NAS 文件库",
                "path": self.nas_root,
                "icon": "📁",
                "permission_mode": "",
                "instructions": "",
                "created": now,
                "updated": now,
            },
        ]

    def list_projects(self) -> list:
        with AGENT_LOCK:
            raw = self._load_json(self.projects_path, [])
            if not isinstance(raw, list) or not raw:
                raw = self._default_projects()
                self._save_json(self.projects_path, raw)
            out = []
            for p in raw:
                if not isinstance(p, dict) or not p.get("id"):
                    continue
                path = os.path.abspath(os.path.expanduser(str(p.get("path") or self.base_dir)))
                pm = str(p.get("permission_mode") or "")
                if pm not in ("", *PERMISSION_MODES):
                    pm = ""
                out.append({
                    "id": str(p["id"]),
                    "name": str(p.get("name") or os.path.basename(path) or "未命名项目")[:48],
                    "path": path,
                    "exists": os.path.isdir(path),
                    "icon": str(p.get("icon") or "📁")[:8],
                    "permission_mode": pm,
                    "instructions": str(p.get("instructions") or "")[:2000],
                    "created": int(p.get("created") or 0),
                    "updated": int(p.get("updated") or 0),
                })
            return out

    def get_project(self, project_id: str) -> dict:
        projs = self.list_projects()
        if project_id:
            hit = next((p for p in projs if p["id"] == project_id), None)
            if hit:
                return hit
        return projs[0]

    def create_project(
        self,
        name: str,
        path: str,
        icon: str = "📁",
        permission_mode: str = "",
        instructions: str = "",
        mkdir: bool = True,
    ) -> dict:
        clean_path = str(path or "").strip()
        if not clean_path:
            # Default under <nas_root>/Projects/<name>
            safe_slug = re.sub(r"[^\w\u4e00-\u9fff.-]+", "_", (name or "project").strip()).strip("_") or f"proj_{int(time.time())}"
            clean_path = os.path.join(self.nas_root, "Projects", safe_slug)
        abs_path = self._resolve_agent_path(clean_path)
        if mkdir:
            os.makedirs(abs_path, exist_ok=True)
        elif not os.path.isdir(abs_path):
            raise RuntimeError(f"文件夹不存在：{abs_path}")
        clean_name = (str(name or "").strip() or os.path.basename(abs_path) or "新项目")[:48]
        pm = str(permission_mode or "").strip()
        if pm not in ("", *PERMISSION_MODES):
            pm = ""
        now = int(time.time())
        proj = {
            "id": f"proj_{int(time.time() * 1000)}",
            "name": clean_name,
            "path": abs_path,
            "icon": (str(icon or "📁").strip() or "📁")[:8],
            "permission_mode": pm,
            "instructions": str(instructions or "").strip()[:2000],
            "created": now,
            "updated": now,
        }
        with AGENT_LOCK:
            projs = self._load_json(self.projects_path, [])
            if not isinstance(projs, list) or not projs:
                projs = self._default_projects()
            projs.append(proj)
            self._save_json(self.projects_path, projs)
        return {"ok": True, "project": {**proj, "exists": os.path.isdir(abs_path)}, "projects": self.list_projects()}

    def update_project(self, project_id: str, updates: dict) -> dict:
        pid = str(project_id or "").strip()
        if not pid:
            raise RuntimeError("project_id 不能为空")
        with AGENT_LOCK:
            projs = self._load_json(self.projects_path, [])
            if not isinstance(projs, list) or not projs:
                projs = self._default_projects()
            target = next((p for p in projs if p.get("id") == pid), None)
            if not target:
                raise RuntimeError("项目不存在")
            if str(updates.get("name") or "").strip():
                target["name"] = str(updates["name"]).strip()[:48]
            if str(updates.get("path") or "").strip():
                abs_p = self._resolve_agent_path(str(updates["path"]).strip())
                if updates.get("mkdir"):
                    os.makedirs(abs_p, exist_ok=True)
                target["path"] = abs_p
            if "icon" in updates and str(updates.get("icon") or "").strip():
                target["icon"] = str(updates["icon"]).strip()[:8]
            if "permission_mode" in updates:
                pm = str(updates.get("permission_mode") or "").strip()
                target["permission_mode"] = pm if pm in ("", *PERMISSION_MODES) else ""
            if "instructions" in updates:
                target["instructions"] = str(updates.get("instructions") or "")[:2000]
            target["updated"] = int(time.time())
            self._save_json(self.projects_path, projs)
        return {"ok": True, "project": self.get_project(pid), "projects": self.list_projects()}

    def delete_project(self, project_id: str) -> dict:
        pid = str(project_id or "").strip()
        with AGENT_LOCK:
            projs = self._load_json(self.projects_path, [])
            if not isinstance(projs, list) or len(projs) <= 1:
                raise RuntimeError("至少保留一个项目工作区")
            new_projs = [p for p in projs if p.get("id") != pid]
            if len(new_projs) == len(projs):
                raise RuntimeError("项目不存在")
            self._save_json(self.projects_path, new_projs)
            fallback_id = new_projs[0]["id"]
            sessions = self._load_json(self.sessions_path, [])
            changed = False
            for s in sessions:
                if s.get("project_id") == pid:
                    s["project_id"] = fallback_id
                    changed = True
            if changed:
                self._save_json(self.sessions_path, sessions)
        return {"ok": True, "projects": self.list_projects()}

    def browse_directories(self, raw_path: str = "") -> dict:
        cur = self._resolve_agent_path(raw_path) if raw_path else self.nas_root
        if not os.path.isdir(cur):
            cur = self.nas_root if os.path.isdir(self.nas_root) else self.base_dir
        parent = os.path.dirname(cur) if cur != "/" else ""
        dirs = []
        try:
            for name in sorted(os.listdir(cur)):
                if name.startswith(".") and name not in (".config",):
                    continue
                fp = os.path.join(cur, name)
                if os.path.isdir(fp):
                    dirs.append({"name": name, "path": fp})
                if len(dirs) >= 80:
                    break
        except OSError:
            pass
        roots = [
            {"name": "NAS 根目录", "path": self.nas_root},
            {"name": "NovaNAS 源码", "path": self.base_dir},
            {"name": "Termux Home", "path": os.path.expanduser("~")},
        ]
        return {"ok": True, "path": cur, "parent": parent, "dirs": dirs, "roots": roots}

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

    # ---------------- Agent Inbox & Proactive Push ----------------
    def list_inbox(self, limit: int = 40) -> list:
        items = self._load_json(self.inbox_path, [])
        return items[:limit] if isinstance(items, list) else []

    def clear_inbox(self) -> list:
        with AGENT_LOCK:
            self._save_json(self.inbox_path, [])
        return []

    def mark_inbox_read(self) -> list:
        with AGENT_LOCK:
            items = self._load_json(self.inbox_path, [])
            if isinstance(items, list):
                for it in items:
                    it["read"] = True
                self._save_json(self.inbox_path, items)
            return items if isinstance(items, list) else []

    def push_notification(self, title: str, message: str, level: str = "info", send_external: bool = True, session_id: str = "") -> dict:
        now = int(time.time())
        item = {
            "id": f"n_{int(now * 1000)}",
            "ts": now,
            "time_str": time.strftime("%m-%d %H:%M", time.localtime(now)),
            "title": str(title or "NovaNAS Agent")[:80],
            "message": str(message or "")[:1200],
            "level": level if level in ("info", "warn", "error", "success") else "info",
            "session_id": session_id,
            "read": False,
        }
        with AGENT_LOCK:
            items = self._load_json(self.inbox_path, [])
            if not isinstance(items, list):
                items = []
            items.insert(0, item)
            self._save_json(self.inbox_path, items[:50])

        pushed = False
        push_err = ""
        if send_external:
            cfg = self.load_config()
            nu = (cfg.get("notify_url") or "").strip()
            if nu.startswith(("http://", "https://")):
                try:
                    ctx = ssl._create_unverified_context()
                    opener = self.host["build_opener"](self.host["get_proxy"]() if "api.telegram.org" in nu else "")
                    if "api.day.app" in nu or "/push" in nu and "bark" in nu.lower():
                        # Bark URL: https://api.day.app/<key>/
                        base = nu.rstrip("/")
                        bark_u = f"{base}/{quote(item['title'], safe='')}/{quote(item['message'][:300], safe='')}?group=NovaNAS"
                        req = urllib.request.Request(bark_u, headers={"User-Agent": "NovaNAS-Agent/3.0"})
                        opener.open(req, timeout=10).read()
                    elif "qyapi.weixin.qq.com" in nu:
                        body = json.dumps({"msgtype": "markdown", "markdown": {"content": f"**{item['title']}**\n{item['message']}"}}, ensure_ascii=False).encode("utf-8")
                        req = urllib.request.Request(nu, data=body, headers={"Content-Type": "application/json"}, method="POST")
                        opener.open(req, timeout=10).read()
                    elif "oapi.dingtalk.com" in nu:
                        body = json.dumps({"msgtype": "markdown", "markdown": {"title": item["title"], "text": f"### {item['title']}\n{item['message']}"}}, ensure_ascii=False).encode("utf-8")
                        req = urllib.request.Request(nu, data=body, headers={"Content-Type": "application/json"}, method="POST")
                        opener.open(req, timeout=10).read()
                    elif "api.telegram.org" in nu:
                        sep = "&" if "?" in nu else "?"
                        tg_u = f"{nu}{sep}text={quote(item['title'] + chr(10) + item['message'][:800])}"
                        req = urllib.request.Request(tg_u, headers={"User-Agent": "NovaNAS-Agent/3.0"})
                        opener.open(req, timeout=10).read()
                    else:
                        body = json.dumps({"title": item["title"], "message": item["message"], "level": item["level"], "source": "NovaNAS-Agent"}, ensure_ascii=False).encode("utf-8")
                        req = urllib.request.Request(nu, data=body, headers={"Content-Type": "application/json"}, method="POST")
                        opener.open(req, timeout=10).read()
                    pushed = True
                except Exception as e:
                    push_err = str(e)
        return {"ok": True, "item": item, "external_pushed": pushed, "push_error": push_err}

    # ---------------- Skills (Progressive Disclosure) ----------------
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
                "description": _extract_skill_desc(content, m.get("description", "")),
                "enabled": bool(m.get("enabled", True)),
                "content": content,
            })
        return items

    def get_skill(self, skill_id: str) -> dict:
        key = str(skill_id or "").strip()
        skills = self.list_skills()
        for s in skills:
            if s["id"] == key or s["id"] == key + ".md" or s["name"] == key:
                return s
        return None

    def save_skill(self, skill_id: str, name: str, content: str, enabled: bool = True, description: str = "") -> list:
        sid = re.sub(r"[^a-zA-Z0-9_\u4e00-\u9fff-]+", "_", (skill_id or name or "skill").replace(".md", "")).strip("_")
        if not sid:
            sid = f"skill_{int(time.time())}"
        fn = sid + ".md"
        with AGENT_LOCK:
            with open(os.path.join(self.skills_dir, fn), "w", encoding="utf-8") as f:
                f.write(content[:16000])
            meta = self._load_json(self.skills_meta_path, {})
            meta[fn] = {
                "name": (name or sid).strip()[:60],
                "description": _extract_skill_desc(content, description),
                "enabled": bool(enabled),
            }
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
            "daily_time": (daily_time or "").strip(),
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

    def update_cron(self, cron_id: str, name: str, prompt: str, interval_minutes: int = 0, daily_time: str = "", enabled: bool = True) -> list:
        with AGENT_LOCK:
            crons = self._load_json(self.cron_path, [])
            for c in crons:
                if c.get("id") == cron_id:
                    c["name"] = (name or prompt[:20] or "定时任务").strip()[:60]
                    c["prompt"] = prompt.strip()[:2000]
                    c["interval_minutes"] = max(0, int(interval_minutes or 0))
                    c["daily_time"] = (daily_time or "").strip()
                    c["enabled"] = bool(enabled)
                    break
            self._save_json(self.cron_path, crons)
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
        res = self.chat(session_id=f"cron_{cron_id}", user_msg=f"[定时任务：{task['name']}]\n{task['prompt']}", mode="auto")
        now = int(time.time())
        reply = res.get("reply") or ""
        with AGENT_LOCK:
            crons = self._load_json(self.cron_path, [])
            for c in crons:
                if c.get("id") == cron_id:
                    c["last_run"] = now
                    c["last_result"] = reply[:600]
            self._save_json(self.cron_path, crons)
        self.append_history(f"定时任务「{task['name']}」执行完成")
        self.push_notification(f"定时任务完成 · {task['name']}", reply[:350], level="success", send_external=True, session_id=f"cron_{cron_id}")
        return {"ok": True, "reply": reply, "tools": res.get("tools", []), "crons": self.list_crons()}

    # ---------------- Zero-Token Heartbeat Patrol ----------------
    def run_heartbeat_once(self, force_notify: bool = False) -> dict:
        now = int(time.time())
        self._hb_last_check = now
        alerts = []
        try:
            st = self.host["get_nas_status"]()
            # 1. Disk check
            disk = st.get("disk") or {}
            pct = float(disk.get("percent") or 0)
            if pct >= 88:
                alerts.append(("disk_high", "warn", f"存储空间告警：总使用率已达 {pct:.1f}%（剩余 {disk.get('free_gb', '?')} GB）"))
            # 2. Battery temp & low level
            bat = st.get("battery") or {}
            temp = float(bat.get("temperature") or 0)
            lvl = int(bat.get("percentage") or bat.get("level") or 100)
            plugged = str(bat.get("plugged") or "")
            if temp >= 43.0:
                alerts.append(("bat_hot", "warn", f"手机电池温度偏高：{temp:.1f}°C，建议检查散热或高负载任务"))
            if plugged == "UNPLUGGED" and lvl <= 18:
                alerts.append(("bat_low", "warn", f"手机 NAS 未插电且电量偏低（{lvl}%），请及时接通电源"))
            # 3. Quick WAN TCP probe (zero token, 2.5s timeout)
            wan_ok = False
            for host_ip, port in (("223.5.5.5", 443), ("114.114.114.114", 53)):
                s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                s.settimeout(2.5)
                try:
                    s.connect((host_ip, port))
                    wan_ok = True
                    break
                except Exception:
                    pass
                finally:
                    s.close()
            if not wan_ok:
                alerts.append(("wan_down", "error", "手机 NAS 外网新建连接探测失败（可能是路由器限网或 Wi-Fi 异常）"))
        except Exception as e:
            alerts.append(("hb_err", "error", f"心跳巡检异常：{e}"))

        if not alerts:
            self._hb_last_status = f"一切正常（{time.strftime('%H:%M', time.localtime(now))}）"
            if force_notify:
                self.push_notification("NovaNAS 心跳体检正常", self._hb_last_status, level="success", send_external=True)
            return {"ok": True, "healthy": True, "status": self._hb_last_status, "alerts": []}

        sent = []
        for key, lvl, msg in alerts:
            last_t = self._hb_cooldown.get(key, 0)
            if force_notify or (now - last_t) >= 7200:
                self._hb_cooldown[key] = now
                self.push_notification("NovaNAS 异常告警", msg, level=lvl, send_external=True)
                self.append_history(f"心跳告警：{msg}")
                sent.append(msg)
        self._hb_last_status = f"发现 {len(alerts)} 项异常（{time.strftime('%H:%M', time.localtime(now))}）"
        return {"ok": True, "healthy": False, "status": self._hb_last_status, "alerts": [m for _, _, m in alerts], "notified": sent}

    def start_cron_daemon(self):
        def _loop():
            while True:
                time.sleep(30)
                try:
                    now = int(time.time())
                    hm = time.strftime("%H:%M", time.localtime(now))
                    today = time.strftime("%Y-%m-%d", time.localtime(now))
                    # 1. Cron tasks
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
                    # 2. Zero-token Heartbeat patrol
                    cfg = self.load_config()
                    if cfg.get("heartbeat_enabled", True):
                        iv_sec = max(300, int(cfg.get("heartbeat_interval_min") or 30) * 60)
                        if (now - self._hb_last_check) >= iv_sec:
                            try:
                                self.run_heartbeat_once(force_notify=False)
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
            raise RuntimeError("尚未配置 API Key，请点击右上角「AI 设置」填写")
        url = self.normalize_base(cfg.get("base_url", "")) + endpoint
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "User-Agent": "NovaNAS-AgentCore/4.0",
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

    def list_models(self, override: dict = None) -> list:
        cfg = None
        if isinstance(override, dict) and override:
            base_cfg = self.load_config()
            pid = str(override.get("profile_id") or "").strip()
            ref = next((p for p in base_cfg.get("profiles", []) if p.get("id") == pid), None) if pid else None
            cfg = {
                "base_url": str(override.get("base_url") or (ref.get("base_url") if ref else base_cfg.get("base_url")) or "").strip(),
                "api_key": str(override.get("api_key") or (ref.get("api_key") if ref else base_cfg.get("api_key")) or "").strip(),
                "use_proxy": bool(override["use_proxy"]) if "use_proxy" in override else bool(ref.get("use_proxy") if ref else base_cfg.get("use_proxy")),
            }
        data = self.http_request("GET", "/models", None, cfg=cfg, timeout=15)
        items = data.get("data") or []
        return sorted([str(m.get("id")) for m in items if isinstance(m, dict) and m.get("id")])

    def test_connection(self, override: dict = None) -> dict:
        base_cfg = self.load_config()
        ov = override if isinstance(override, dict) else {}
        pid = str(ov.get("profile_id") or "").strip()
        ref = next((p for p in base_cfg.get("profiles", []) if p.get("id") == pid), None) if pid else None
        cfg = {
            "base_url": str(ov.get("base_url") or (ref.get("base_url") if ref else base_cfg.get("base_url")) or "").strip(),
            "api_key": str(ov.get("api_key") or (ref.get("api_key") if ref else base_cfg.get("api_key")) or "").strip(),
            "model": str(ov.get("model") or (ref.get("model") if ref else base_cfg.get("model")) or "").strip(),
            "use_proxy": bool(ov["use_proxy"]) if "use_proxy" in ov else bool(ref.get("use_proxy") if ref else base_cfg.get("use_proxy")),
        }
        if not cfg["base_url"]:
            raise RuntimeError("请先填写 Base URL")
        if not cfg["api_key"]:
            raise RuntimeError("请先填写 API Key")

        t0 = time.time()
        model = cfg["model"]
        if not model:
            data = self.http_request("GET", "/models", None, cfg=cfg, timeout=15)
            items = data.get("data") or []
            return {
                "ok": True,
                "mode": "models",
                "model": "",
                "models_count": len(items),
                "latency_ms": int((time.time() - t0) * 1000),
            }

        payload = {
            "model": model,
            "messages": [{"role": "user", "content": "Reply with OK"}],
            "max_output_tokens": 16,
        }
        res = self._call_responses(payload, cfg=cfg, timeout=22)
        latency_ms = int((time.time() - t0) * 1000)
        reply = str(res.get("content") or res.get("reasoning") or "").strip()[:80]
        return {
            "ok": True,
            "mode": "responses",
            "model": res.get("model") or model,
            "latency_ms": latency_ms,
            "reply": reply,
        }

    # ---------------- Path Resolver (Max Privilege for NAS Core) ----------------
    def _resolve_agent_path(self, raw_path: str, root_dir: str = "") -> str:
        base = os.path.abspath(root_dir) if root_dir and os.path.isdir(root_dir) else self.base_dir
        p = str(raw_path or "").strip()
        if not p:
            return base
        if p.startswith("~"):
            return os.path.abspath(os.path.expanduser(p))
        if os.path.isabs(p):
            # Support NAS virtual paths like /Notes/a.md or /Movies if not an existing real OS path
            if not os.path.exists(p) and not p.startswith(("/data/", "/storage/", "/sdcard/", "/tmp/", "/etc/", "/proc/")):
                try:
                    return self.host["safe_nas_path"](p)
                except Exception:
                    pass
            return os.path.abspath(p)
        # Resolve relative paths inside the active project's workspace directory!
        return os.path.abspath(os.path.join(base, p))

    def _is_path_inside(self, target_path: str, root_dir: str) -> bool:
        try:
            tp = os.path.realpath(target_path)
            rd = os.path.realpath(root_dir)
            return tp == rd or tp.startswith(rd + os.sep)
        except Exception:
            return False

    def _check_tool_permission(self, name: str, args: dict, run: AgentRun = None):
        """Enforce Codex/Antigravity permission modes (readonly / ask / auto_edit / full_access).

        Returns None if allowed, or a JSON error string if blocked/denied.
        """
        if run is None:
            return None
        pm = run.permission_mode or "ask"
        if pm == "full_access":
            return None

        cat = "mcp" if name.startswith("mcp__") else TOOL_RISK_CATEGORY.get(name, "system")
        if cat == "read":
            return None

        # Read-only mode strictly blocks all write / shell / system / mcp operations
        if pm == "readonly":
            return json.dumps({
                "error": f"当前处于「只读模式 (readonly)」，已拦截 {RISK_CATEGORY_LABELS.get(cat, cat)} 工具 `{name}`。请告知用户如需执行修改/命令，可在输入框切换为「询问审批」「自动编辑」或「完全自主」权限。",
                "permission_denied": True,
                "permission_mode": pm,
            }, ensure_ascii=False)

        # Build concise human-readable approval detail
        ws = run.workspace_dir or self.base_dir
        detail = ""
        outside_ws = False
        if name == "run_shell":
            cmd = str(args.get("command") or "").strip()
            cwd = self._resolve_agent_path(str(args.get("cwd") or ws), ws)
            detail = f"$ {cmd}\n工作目录: {cwd}"
        elif name in ("code_edit", "code_write", "write_text_file"):
            fp = self._resolve_agent_path(str(args.get("path") or ""), ws)
            outside_ws = not self._is_path_inside(fp, ws)
            detail = f"目标文件: {fp}" + ("（⚠️ 超出当前项目目录）" if outside_ws else "")
        elif name == "code_deploy":
            detail = f"部署动作: {args.get('action', 'check')} | 说明: {args.get('msg', '')}"
        elif name in ("service_control", "proxy_control", "pc_remote_control", "cron_manage"):
            detail = f"{name}: {json.dumps(args, ensure_ascii=False)[:260]}"
        else:
            detail = f"{name}: {json.dumps(args, ensure_ascii=False)[:260]}"

        # auto_edit automatically allows in-workspace write operations (still asks for outside-ws, shell, system, mcp)
        if pm == "auto_edit" and cat == "write" and not outside_ws:
            return None

        # Check session-level whitelist ("allow_session" granted earlier in this chat)
        allowed_cats = self._session_allowed_cats.get(run.session_id)
        if allowed_cats and cat in allowed_cats and not outside_ws:
            return None

        # Ask user interactively via SSE approval card and wait for decision!
        decision = run.request_approval(name, cat, args, detail)
        if decision == "allow":
            return None
        if decision == "allow_session":
            self._session_allowed_cats.setdefault(run.session_id, set()).add(cat)
            return None
        return json.dumps({
            "error": f"用户拒绝执行 `{name}`（{detail[:160]}）。请停止该敏感操作，尊重用户决定并询问下一步指示。",
            "permission_denied": True,
            "user_denied": True,
        }, ensure_ascii=False)

    # ---------------- Zero-Dependency MCP Client (HTTP & Stdio JSON-RPC 2.0) ----------------
    def _load_mcp_servers_raw(self) -> list:
        d = self._load_json(self.mcp_path, [])
        return d if isinstance(d, list) else []

    def _save_mcp_servers_raw(self, servers: list):
        self._save_json(self.mcp_path, servers)
        try:
            os.chmod(self.mcp_path, 0o600)
        except OSError:
            pass

    def list_mcp_servers(self) -> list:
        out = []
        for s in self._load_mcp_servers_raw():
            if not isinstance(s, dict):
                continue
            item = dict(s)
            hdrs = item.get("headers") or {}
            if isinstance(hdrs, dict) and hdrs:
                item["has_headers"] = True
                item["headers_keys"] = list(hdrs.keys())
            else:
                item["has_headers"] = False
                item["headers_keys"] = []
            item.pop("headers", None)
            out.append(item)
        return out

    def save_mcp_server(self, server_id: str, name: str, transport: str = "http", url: str = "", headers: dict = None, command: str = "", args: list = None, enabled: bool = True) -> list:
        sid = re.sub(r"[^a-zA-Z0-9_-]+", "_", (server_id or name or "mcp").strip()).strip("_")[:28] or f"mcp_{int(time.time())}"
        tp = "stdio" if str(transport).lower() == "stdio" else "http"
        with AGENT_LOCK:
            srvs = self._load_mcp_servers_raw()
            existing = next((x for x in srvs if x.get("id") == sid), None)
            if existing is None:
                existing = {"id": sid, "tools": [], "last_sync": 0, "last_error": ""}
                srvs.append(existing)
            existing["name"] = (name or sid).strip()[:50]
            existing["transport"] = tp
            existing["enabled"] = bool(enabled)
            if tp == "http":
                existing["url"] = str(url or "").strip()
                if isinstance(headers, dict) and headers:
                    existing["headers"] = headers
            else:
                existing["command"] = str(command or "").strip()
                existing["args"] = [str(a) for a in (args or []) if str(a).strip()]
            self._save_mcp_servers_raw(srvs)
        return self.list_mcp_servers()

    def toggle_mcp_server(self, server_id: str, enabled: bool) -> list:
        with AGENT_LOCK:
            srvs = self._load_mcp_servers_raw()
            for x in srvs:
                if x.get("id") == server_id:
                    x["enabled"] = bool(enabled)
            self._save_mcp_servers_raw(srvs)
        return self.list_mcp_servers()

    def delete_mcp_server(self, server_id: str) -> list:
        with AGENT_LOCK:
            srvs = [x for x in self._load_mcp_servers_raw() if x.get("id") != server_id]
            self._save_mcp_servers_raw(srvs)
        return self.list_mcp_servers()

    def _mcp_rpc_http(self, srv: dict, requests_list: list, timeout: int = 18) -> list:
        url = str(srv.get("url") or "").strip()
        if not url.startswith(("http://", "https://")):
            raise RuntimeError("MCP HTTP URL 无效")
        px = self.host["get_proxy"]() if not url.startswith(("http://127.", "http://localhost", "http://192.168.")) else ""
        opener = self.host["build_opener"](px)
        base_hdrs = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "User-Agent": "NovaNAS-AgentCore/4.0",
        }
        if isinstance(srv.get("headers"), dict):
            base_hdrs.update(srv["headers"])
        session_id = ""
        results = []
        for req_obj in requests_list:
            hdrs = dict(base_hdrs)
            if session_id:
                hdrs["Mcp-Session-Id"] = session_id
            data = json.dumps(req_obj, ensure_ascii=False).encode("utf-8")
            req = urllib.request.Request(url, data=data, headers=hdrs, method="POST")
            with opener.open(req, timeout=timeout) as resp:
                sid_h = resp.headers.get("Mcp-Session-Id") or resp.headers.get("mcp-session-id")
                if sid_h:
                    session_id = sid_h
                raw = resp.read(1024 * 1024).decode("utf-8", errors="replace").strip()
                if not raw or "id" not in req_obj:
                    results.append({})
                    continue
                if raw.startswith("{") or raw.startswith("["):
                    results.append(json.loads(raw))
                else:
                    # Parse SSE response body
                    parsed_obj = {}
                    for ln in raw.splitlines():
                        if ln.startswith("data:"):
                            try:
                                parsed_obj = json.loads(ln[5:].strip())
                            except Exception:
                                pass
                    results.append(parsed_obj)
        return results

    def _mcp_rpc_stdio(self, srv: dict, requests_list: list, timeout: int = 20) -> list:
        cmd = str(srv.get("command") or "").strip()
        args = srv.get("args") or []
        if not cmd:
            raise RuntimeError("MCP Stdio command 不能为空")
        proc = subprocess.Popen(
            [cmd] + [str(a) for a in args],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            cwd=self.base_dir,
        )
        try:
            payload = "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in requests_list).encode("utf-8")
            out, err = proc.communicate(input=payload, timeout=timeout)
            lines = out.decode("utf-8", errors="replace").splitlines()
            by_id = {}
            for ln in lines:
                ln = ln.strip()
                if not ln.startswith("{"):
                    continue
                try:
                    obj = json.loads(ln)
                    if "id" in obj:
                        by_id[obj["id"]] = obj
                except Exception:
                    continue
            return [by_id.get(r.get("id"), {}) for r in requests_list]
        finally:
            try:
                proc.kill()
                proc.wait(timeout=1.0)
            except Exception:
                pass

    def _mcp_exchange(self, srv: dict, final_method: str, final_params: dict = None, timeout: int = 18) -> dict:
        reqs = [
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {},
                    "clientInfo": {"name": "NovaNAS-AgentCore", "version": "4.0"},
                },
            },
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": final_method, "params": final_params or {}},
        ]
        if srv.get("transport") == "stdio":
            res_list = self._mcp_rpc_stdio(srv, reqs, timeout=timeout)
        else:
            res_list = self._mcp_rpc_http(srv, reqs, timeout=timeout)
        ans = res_list[-1] if res_list else {}
        if isinstance(ans, dict) and ans.get("error"):
            raise RuntimeError(f"MCP error: {ans['error']}")
        return (ans.get("result") or {}) if isinstance(ans, dict) else {}

    def discover_mcp_server(self, server_id: str) -> dict:
        srvs = self._load_mcp_servers_raw()
        srv = next((x for x in srvs if x.get("id") == server_id), None)
        if not srv:
            raise RuntimeError(f"未找到 MCP 服务：{server_id}")
        try:
            res = self._mcp_exchange(srv, "tools/list", {}, timeout=18)
            raw_tools = res.get("tools") or []
            clean_tools = []
            for t in raw_tools[:40]:
                if not isinstance(t, dict) or not t.get("name"):
                    continue
                clean_tools.append({
                    "name": str(t["name"]),
                    "description": str(t.get("description") or "")[:240],
                    "inputSchema": t.get("inputSchema") if isinstance(t.get("inputSchema"), dict) else {"type": "object", "properties": {}},
                })
            with AGENT_LOCK:
                srvs2 = self._load_mcp_servers_raw()
                for x in srvs2:
                    if x.get("id") == server_id:
                        x["tools"] = clean_tools
                        x["last_sync"] = int(time.time())
                        x["last_error"] = ""
                self._save_mcp_servers_raw(srvs2)
            return {"ok": True, "count": len(clean_tools), "tools": clean_tools, "servers": self.list_mcp_servers()}
        except Exception as e:
            with AGENT_LOCK:
                srvs2 = self._load_mcp_servers_raw()
                for x in srvs2:
                    if x.get("id") == server_id:
                        x["last_error"] = str(e)[:240]
                self._save_mcp_servers_raw(srvs2)
            raise

    def get_mcp_tools_spec(self) -> list:
        specs = []
        for s in self._load_mcp_servers_raw():
            if not s.get("enabled", True):
                continue
            sid = s.get("id") or "mcp"
            sname = s.get("name") or sid
            for t in (s.get("tools") or []):
                tname = str(t.get("name") or "").strip()
                if not tname:
                    continue
                safe_t = re.sub(r"[^a-zA-Z0-9_-]+", "_", tname)
                specs.append({
                    "type": "function",
                    "function": {
                        "name": f"mcp__{sid}__{safe_t}",
                        "description": f"[MCP:{sname}] {t.get('description') or tname}",
                        "parameters": t.get("inputSchema") or {"type": "object", "properties": {}},
                    },
                })
        return specs

    def call_mcp_tool(self, full_name: str, arguments: dict) -> str:
        m = re.match(r"^mcp__([^_][^ ]*?)__(.+)$", full_name)
        if not m:
            return json.dumps({"error": f"无效的 MCP 工具名：{full_name}"}, ensure_ascii=False)
        sid, safe_t = m.group(1), m.group(2)
        srvs = self._load_mcp_servers_raw()
        srv = next((x for x in srvs if x.get("id") == sid and x.get("enabled", True)), None)
        if not srv:
            return json.dumps({"error": f"MCP 服务 {sid} 未启用或不存在"}, ensure_ascii=False)
        orig_t = safe_t
        for t in (srv.get("tools") or []):
            if re.sub(r"[^a-zA-Z0-9_-]+", "_", str(t.get("name") or "")) == safe_t:
                orig_t = str(t["name"])
                break
        res = self._mcp_exchange(srv, "tools/call", {"name": orig_t, "arguments": arguments or {}}, timeout=25)
        return json.dumps(res, ensure_ascii=False)[:6000]

    # ---------------- ToolRegistry (Pi-style Minimal Core + On-Demand Toolsets) ----------------
    def get_tools_spec(self, enable_shell: bool = True, mode: str = "auto", active_toolsets: set = None, allow_names: set = None) -> list:
        if mode == "chat":
            return []
        all_tools = [
            {
                "type": "function",
                "function": {
                    "name": "load_skill",
                    "description": "按需加载指定技能的完整操作手册（仅当任务命中技能目录中的某项场景时调用）。",
                    "parameters": {
                        "type": "object",
                        "properties": {"skill_id": {"type": "string", "description": "技能 ID，如 novanas_dev.md、nas_ops.md"}},
                        "required": ["skill_id"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "load_toolset",
                    "description": "按需挂载专业工具分组到当前会话（平时只暴露精简核心工具以节省 Token；需要服务/代理/文件下载/账单远控/联网/记忆定时/MCP 时先挂载对应分组）。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "toolsets": {
                                "type": "array",
                                "items": {"type": "string", "enum": list(TOOLSET_META.keys())},
                                "description": "要挂载的工具组名列表，如 ['nas_ops'] 或 ['web_net', 'life_pc']",
                            },
                        },
                        "required": ["toolsets"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "spawn_subagent",
                    "description": "派发一个拥有干净独立上下文的轻量子 Agent 执行专项调研/代码分析/运维诊断，只返回精炼结论，避免大量读文件/搜网页污染主对话上下文。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "role": {"type": "string", "description": "子 Agent 角色名，如 代码调研员 / 日志诊断专家"},
                            "task": {"type": "string", "description": "清晰明确的子任务目标与期望输出格式"},
                            "profile": {"type": "string", "enum": ["research", "coder", "ops"], "description": "research=只读调研(默认), coder=编码修改, ops=系统排障"},
                            "max_rounds": {"type": "integer", "description": "子 Agent 最大轮次（3-10，默认 6）"},
                        },
                        "required": ["role", "task"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "plan_tasks",
                    "description": "为复杂多步任务创建或更新实时执行清单（会实时显示在用户界面上）。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "tasks": {
                                "type": "array",
                                "items": {
                                    "type": "object",
                                    "properties": {
                                        "title": {"type": "string"},
                                        "status": {"type": "string", "enum": ["pending", "in_progress", "done", "failed"]},
                                    },
                                    "required": ["title", "status"],
                                },
                            },
                        },
                        "required": ["tasks"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "code_read",
                    "description": "按行号精准读取 ~/novanas/、~/ 或 /sdcard/NAS/ 下的任意源码/文本文件（支持大文件分段读取）。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "path": {"type": "string", "description": "文件路径，相对路径默认在 ~/novanas/ 下，如 server.py、static/app.js、DEV_HANDOFF.md"},
                            "start_line": {"type": "integer", "description": "起始行号（从 1 开始，默认 1）"},
                            "end_line": {"type": "integer", "description": "结束行号（默认 start_line+199，单次最多 350 行）"},
                        },
                        "required": ["path"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "code_grep",
                    "description": "在源码目录或指定文件中高速正则搜索关键词，返回 文件:行号:内容。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "pattern": {"type": "string", "description": "正则表达式或关键词"},
                            "path": {"type": "string", "description": "搜索目录或文件（默认 ~/novanas）"},
                            "file_glob": {"type": "string", "description": "可选文件名过滤，如 *.py、*.js"},
                        },
                        "required": ["pattern"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "code_edit",
                    "description": "精准局部替换文件内容（Search-and-Replace）并返回统一 diff，比整文件覆写安全可靠。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "path": {"type": "string", "description": "目标文件路径（相对路径默认在 ~/novanas/ 下）"},
                            "old_text": {"type": "string", "description": "要替换的精确原文本片段（含缩进）"},
                            "new_text": {"type": "string", "description": "替换后的新文本"},
                            "replace_all": {"type": "boolean", "description": "若存在多处匹配是否全部替换（默认 false）"},
                        },
                        "required": ["path", "old_text", "new_text"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "code_write",
                    "description": "创建新文件或覆写/追加任意文本文件（支持 ~/novanas/、~/、/sdcard/NAS/）。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "path": {"type": "string"},
                            "content": {"type": "string"},
                            "append": {"type": "boolean", "description": "是否追加写入（默认 false 覆写）"},
                        },
                        "required": ["path", "content"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "code_deploy",
                    "description": "NovaNAS 安全代码检查、Git 查看、安全热部署（带语法/导入体检 + nas-live 快照 + 失败自动回滚）与一键回滚。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "action": {"type": "string", "enum": ["check", "deploy", "rollback", "git_status", "git_log", "git_diff"]},
                            "msg": {"type": "string", "description": "deploy 时的提交说明"},
                        },
                        "required": ["action"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "get_nas_status",
                    "description": "获取 NovaNAS 手机实时状态：CPU、内存、内部+TF卡存储、电池电量与温度、运行时间、IP 及全部服务状态。",
                    "parameters": {"type": "object", "properties": {}, "required": []},
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "service_control",
                    "description": "控制或查询 NAS 全部 5 项服务（openlist、qbittorrent、minidlna、cloudflared、mihomo）。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "service": {"type": "string", "enum": ["openlist", "qbittorrent", "minidlna", "cloudflared", "mihomo"]},
                            "action": {"type": "string", "enum": ["start", "stop", "restart", "status"]},
                        },
                        "required": ["service", "action"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "proxy_control",
                    "description": "直接控制内置 Mihomo 代理中心：查状态/节点(status)、切模式(mode)、切节点(select)、组测速(test_group)。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "action": {"type": "string", "enum": ["status", "mode", "select", "test_group"]},
                            "mode": {"type": "string", "enum": ["rule", "global", "direct"]},
                            "group": {"type": "string", "description": "策略组名称"},
                            "node": {"type": "string", "description": "节点名称"},
                        },
                        "required": ["action"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "list_or_search_files",
                    "description": "浏览 NAS 目录（含 /SDCard）或按关键词全盘搜索文件。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "path": {"type": "string", "description": "目录路径，如 '/'、'/Movies'、'/SDCard'"},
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
                    "description": "读取 NAS 数据目录中的文本/Markdown/JSON 文件。",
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
                    "description": "在 NAS 数据目录创建或写入文本/Markdown 文件（如 /Notes/report.md）。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "path": {"type": "string"},
                            "content": {"type": "string"},
                        },
                        "required": ["path", "content"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "memory_save",
                    "description": "将重要长期事实或用户偏好写入永久记忆 MEMORY.md。",
                    "parameters": {
                        "type": "object",
                        "properties": {"note": {"type": "string"}},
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
                    "name": "manage_skill",
                    "description": "查看、创建、更新或开关 Agent 自己的按需技能手册（实现自我进化）。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "action": {"type": "string", "enum": ["list", "save", "toggle", "delete"]},
                            "id": {"type": "string"},
                            "name": {"type": "string"},
                            "description": {"type": "string", "description": "一句话触发条件描述"},
                            "content": {"type": "string"},
                            "enabled": {"type": "boolean"},
                        },
                        "required": ["action"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "cron_manage",
                    "description": "查看、创建、删除或立即运行后台定时任务。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "action": {"type": "string", "enum": ["list", "add", "delete"]},
                            "name": {"type": "string"},
                            "prompt": {"type": "string"},
                            "daily_time": {"type": "string", "description": "HH:MM"},
                            "interval_minutes": {"type": "integer"},
                            "id": {"type": "string"},
                        },
                        "required": ["action"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "notify_user",
                    "description": "向用户发送主动通知（写入 Agent 收件箱，并经已配置的 Bark/Telegram/企业微信/Webhook 推送到手机）。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "title": {"type": "string"},
                            "message": {"type": "string"},
                            "level": {"type": "string", "enum": ["info", "success", "warn", "error"]},
                        },
                        "required": ["title", "message"],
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
                    "description": "写入一段文字或总结到跨端临时剪贴板。",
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
                    "description": "联网搜索实时资讯、新闻、天气、技术文档与资料。",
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
                    "description": "通过局域网魔术包（Wake-on-LAN）远程唤醒家里电脑。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "device": {"type": "string"},
                            "mac": {"type": "string"},
                        },
                        "required": [],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "ytdlp_download",
                    "description": "使用 yt-dlp 后台下载 B站/YouTube/抖音/X 等在线视频为 MP4 或提取 MP3。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "url": {"type": "string"},
                            "mode": {"type": "string", "enum": ["video", "audio"]},
                        },
                        "required": ["url"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "add_bill_records",
                    "description": "将消费或收入账单整理并写入 NovaNAS 账单统计系统。请务必从预设细分分类中选择最准确的一项，尽量不要笼统归入'其他'。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "items": {
                                "type": "array",
                                "items": {
                                    "type": "object",
                                    "properties": {
                                        "date": {"type": "string"},
                                        "type": {"type": "string", "enum": ["expense", "income"]},
                                        "amount": {"type": "number"},
                                        "category": {
                                            "type": "string",
                                            "enum": [
                                                "餐饮", "零食饮品", "烟酒茶", "交通", "居住",
                                                "会员订阅", "数码云服务", "礼品鲜花", "购物",
                                                "娱乐", "运动健身", "医疗", "社交", "其他",
                                                "工资", "兼职", "理财", "退款",
                                            ],
                                            "description": "支出优先细分：买烟/酒/茶->烟酒茶，软件/视频/网盘会员->会员订阅，域名/服务器/VPS/API/数码配件->数码云服务，鲜花/礼物->礼品鲜花，零食/饮料/奶茶/咖啡->零食饮品，正餐/买菜->餐饮，充电/打车/地铁->交通，水电燃气房租->居住，运动器材/健身->运动健身；仅确实无法归类时再用'其他'。",
                                        },
                                        "note": {"type": "string"},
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
                        "properties": {"month": {"type": "string"}},
                        "required": [],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "fitness_log",
                    "description": "向 NovaNAS 健身与饮食中心记录餐食、居家训练、体重或喝水（支持 type='meal'|'workout'|'body'|'water'）。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "type": {"type": "string", "enum": ["meal", "workout", "body", "water"]},
                            "date": {"type": "string", "description": "YYYY-MM-DD，留空为今天"},
                            "meal_type": {"type": "string", "enum": ["breakfast", "lunch", "dinner", "snack"], "description": "单餐记录可用的默认餐次"},
                            "items": {
                                "type": "array",
                                "description": "按实际用餐时段逐项记录。一次提及多餐时为每项设置 meal_type；同种食物在不同餐出现时分别记录。",
                                "items": {
                                    "type": "object",
                                    "properties": {
                                        "name": {"type": "string"}, "portion": {"type": "string"},
                                        "meal_type": {"type": "string", "enum": ["breakfast", "lunch", "dinner", "snack"]},
                                        "kcal": {"type": "number"}, "protein": {"type": "number"},
                                        "carbs": {"type": "number"}, "fat": {"type": "number"},
                                    },
                                    "required": ["name", "meal_type"],
                                },
                            },
                            "title": {"type": "string", "description": "训练名称"},
                            "duration_min": {"type": "integer"},
                            "est_kcal": {"type": "integer"},
                            "exercises": {"type": "array", "items": {"type": "object"}},
                            "cardio": {"type": "array", "items": {"type": "object"}},
                            "weight_kg": {"type": "number"},
                            "body_fat": {"type": "number"},
                            "delta_ml": {"type": "integer", "description": "喝水增量 ml，如 250 或 500"},
                        },
                        "required": ["type"],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "fitness_summary",
                    "description": "查询 NovaNAS 健身与饮食中心的今日或近 N 天热量摄入、三大营养素、喝水、训练打卡与体重趋势。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "date": {"type": "string", "description": "YYYY-MM-DD，留空为今天"},
                            "days": {"type": "integer", "description": "返回最近 N 天趋势（默认 7）"},
                        },
                        "required": [],
                    },
                },
            },
            {
                "type": "function",
                "function": {
                    "name": "pc_remote_control",
                    "description": "远程查看或控制家里的 Fedora 44 电脑（status/wol/power/volume/open_url/clipboard）。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "type": {"type": "string", "enum": ["status", "wol", "power", "volume", "open_url", "clipboard"]},
                            "action": {"type": "string"},
                            "minutes": {"type": "integer"},
                            "level": {"type": "integer"},
                            "mute": {"type": "boolean"},
                            "url": {"type": "string"},
                            "text": {"type": "string"},
                        },
                        "required": ["type"],
                    },
                },
            },
        ]
        if enable_shell:
            all_tools.append({
                "type": "function",
                "function": {
                    "name": "run_shell",
                    "description": "在手机 Termux 环境中执行 Shell 命令（默认工作目录 ~/novanas，支持最高 60 秒超时；重启 server.py 请用 code_deploy）。",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "command": {"type": "string"},
                            "cwd": {"type": "string", "description": "可选工作目录，默认 ~/novanas"},
                            "timeout": {"type": "integer", "description": "超时秒数（5-60，默认 25）"},
                        },
                        "required": ["command"],
                    },
                },
            })

        if allow_names is not None:
            return [t for t in all_tools if t["function"]["name"] in allow_names]

        # Dynamic minimal filtering: Core 9 tools + explicitly mounted toolsets
        allowed = set(CORE_TOOL_NAMES)
        mounted = set(active_toolsets or ())
        for ts in mounted:
            meta = TOOLSET_META.get(ts)
            if meta:
                allowed.update(meta["tools"])
        filtered = [t for t in all_tools if t["function"]["name"] in allowed]
        if "mcp" in mounted:
            filtered.extend(self.get_mcp_tools_spec())
        return filtered

    def _run_subagent(self, role: str, task: str, profile: str = "research", max_rounds: int = 6, parent_run: AgentRun = None) -> dict:
        cfg = self.load_config()
        model = parent_run.model if parent_run else (cfg.get("model") or "gpt-6.2-sol")
        prof_key = profile if profile in SUBAGENT_PROFILES else "research"
        prof = SUBAGENT_PROFILES[prof_key]
        rounds = max(2, min(10, int(max_rounds or 6)))
        allow_names = set(prof["tools"])
        tools_spec = self.get_tools_spec(enable_shell=bool(cfg.get("enable_shell", True)), mode="auto", allow_names=allow_names)
        cancel_ev = parent_run.cancel_event if parent_run else None

        sub_id = f"sub_{int(time.time() * 1000)}"
        if parent_run:
            parent_run.emit({"type": "subagent_start", "sub_id": sub_id, "role": role, "profile": prof_key, "task": task[:120]})

        api_msgs = [
            {
                "role": "system",
                "content": (
                    f"你是 NovaNAS 主 Agent 派发的专项子代理，角色：{role}（模式：{prof_key}）。\n"
                    f"你拥有干净独立的上下文，请高效调用工具完成任务，最终输出一份精简、高密度、包含关键路径/行号/数据的中文结论报告给主 Agent。"
                ),
            },
            {"role": "user", "content": task},
        ]
        steps = []
        final_text = ""
        for r_idx in range(rounds):
            if cancel_ev and cancel_ev.is_set():
                final_text = "（子代理随主任务被中断）"
                break
            payload = {"model": model, "messages": api_msgs}
            if tools_spec:
                payload["tools"] = tools_spec
                payload["tool_choice"] = "auto"
            resp = self._call_responses(payload, cfg=cfg, timeout=90)
            tcalls = resp.get("tool_calls") or []
            if tcalls:
                api_msgs.append({
                    "role": "assistant",
                    "content": resp.get("content") or None,
                    "tool_calls": tcalls,
                })
                for tc in tcalls:
                    if cancel_ev and cancel_ev.is_set():
                        break
                    fn = tc.get("function") or {}
                    fname = fn.get("name") or ""
                    try:
                        pargs = json.loads(fn.get("arguments") or "{}")
                    except Exception:
                        pargs = {}
                    res_str = self.execute_tool(fname, pargs, enable_shell=bool(cfg.get("enable_shell", True)), run=None)
                    steps.append({"name": fname, "ok": '"error"' not in res_str[:120]})
                    api_msgs.append({
                        "role": "tool",
                        "tool_call_id": tc.get("id") or f"sc_{r_idx}",
                        "name": fname,
                        "content": res_str[:5000],
                    })
                continue
            final_text = str(resp.get("content") or resp.get("reasoning") or "").strip()
            break

        if not final_text and steps:
            api_msgs.append({"role": "user", "content": "请停止调用工具，直接基于上述结果给出简洁精准的中文结论摘要。"})
            resp = self._call_responses({"model": model, "messages": api_msgs}, cfg=cfg, timeout=60)
            final_text = str(resp.get("content") or "").strip()

        if parent_run:
            parent_run.emit({"type": "subagent_end", "sub_id": sub_id, "role": role, "steps": len(steps), "preview": final_text[:260]})
        return {"ok": True, "role": role, "profile": prof_key, "steps": len(steps), "report": final_text[:4500]}

    def execute_tool(self, name: str, args: dict, enable_shell: bool = True, run: AgentRun = None) -> str:
        try:
            perm_err = self._check_tool_permission(name, args, run=run)
            if perm_err:
                return perm_err
            ws = (run.workspace_dir if (run and run.workspace_dir) else self.base_dir)

            if name == "load_skill":
                sid = str(args.get("skill_id") or "").strip()
                sk = self.get_skill(sid)
                if not sk:
                    avail = [s["id"] for s in self.list_skills() if s.get("enabled")]
                    return json.dumps({"error": f"未找到技能 {sid}", "available": avail}, ensure_ascii=False)
                if run is not None:
                    with run.cond:
                        if sk["id"] not in run.skills_loaded:
                            run.skills_loaded.append(sk["id"])
                    run.emit({"type": "skill_loaded", "id": sk["id"], "name": sk["name"]})
                return json.dumps({"ok": True, "id": sk["id"], "name": sk["name"], "content": sk["content"]}, ensure_ascii=False)

            if name == "load_toolset":
                req_sets = args.get("toolsets") or []
                if isinstance(req_sets, str):
                    req_sets = [req_sets]
                mounted_now = []
                tools_added = []
                for ts in req_sets:
                    ts = str(ts).strip()
                    if ts not in TOOLSET_META:
                        continue
                    if run is not None:
                        with run.cond:
                            run.toolsets_loaded.add(ts)
                        run.emit({"type": "toolset_loaded", "id": ts, "name": TOOLSET_META[ts]["name"]})
                    mounted_now.append(ts)
                    if ts == "mcp":
                        tools_added.extend([t["function"]["name"] for t in self.get_mcp_tools_spec()])
                    else:
                        tools_added.extend(sorted(TOOLSET_META[ts]["tools"]))
                return json.dumps({"ok": True, "mounted": mounted_now, "tools_now_available": tools_added}, ensure_ascii=False)

            if name == "spawn_subagent":
                role = str(args.get("role") or "专项调研员").strip()[:40]
                task = str(args.get("task") or "").strip()
                if not task:
                    return json.dumps({"error": "子任务 task 不能为空"}, ensure_ascii=False)
                prof = str(args.get("profile") or "research").strip()
                mr = int(args.get("max_rounds") or 6)
                res = self._run_subagent(role, task, profile=prof, max_rounds=mr, parent_run=run)
                return json.dumps(res, ensure_ascii=False)

            if name.startswith("mcp__"):
                return self.call_mcp_tool(name, args)

            if name == "plan_tasks":
                raw_tasks = args.get("tasks") or []
                clean = []
                for t in raw_tasks[:15]:
                    if not isinstance(t, dict):
                        continue
                    title = str(t.get("title") or "").strip()[:80]
                    st = str(t.get("status") or "pending")
                    if st not in ("pending", "in_progress", "done", "failed"):
                        st = "pending"
                    if title:
                        clean.append({"title": title, "status": st})
                if run is not None:
                    with run.cond:
                        run.plan = clean
                    run.emit({"type": "plan", "tasks": clean})
                return json.dumps({"ok": True, "count": len(clean)}, ensure_ascii=False)

            if name == "code_read":
                fp = self._resolve_agent_path(str(args.get("path") or ""), ws)
                if not os.path.isfile(fp):
                    return json.dumps({"error": f"文件不存在：{fp}"}, ensure_ascii=False)
                start_l = max(1, int(args.get("start_line") or 1))
                end_l = int(args.get("end_line") or (start_l + 199))
                end_l = min(end_l, start_l + 349)
                with open(fp, "r", encoding="utf-8", errors="replace") as f:
                    all_lines = f.readlines()
                total = len(all_lines)
                sliced = all_lines[start_l - 1 : end_l]
                numbered = "".join(f"{i}: {line}" for i, line in enumerate(sliced, start=start_l))
                return json.dumps({
                    "path": fp,
                    "total_lines": total,
                    "start_line": start_l,
                    "end_line": min(end_l, total),
                    "content": numbered[:14000],
                }, ensure_ascii=False)

            if name == "code_grep":
                pat = str(args.get("pattern") or "").strip()
                if not pat:
                    return json.dumps({"error": "pattern 不能为空"}, ensure_ascii=False)
                root = self._resolve_agent_path(str(args.get("path") or ws), ws)
                glob_pat = str(args.get("file_glob") or "").strip()
                try:
                    rx = re.compile(pat, re.I)
                except re.error as e:
                    return json.dumps({"error": f"正则语法错误：{e}"}, ensure_ascii=False)
                skip_dirs = {".git", "__pycache__", "node_modules", "thumbs", "clipboard_tmp", "venera_data", "venera_rt"}
                hits = []
                def _scan_file(fpath, rel_display):
                    if fpath.endswith((".min.js", ".webp", ".png", ".jpg", ".zip", ".gz", ".pyc", ".log")):
                        return
                    if glob_pat and not fnmatch.fnmatch(os.path.basename(fpath), glob_pat):
                        return
                    try:
                        if os.path.getsize(fpath) > 1500000:
                            return
                        with open(fpath, "r", encoding="utf-8", errors="ignore") as f:
                            for idx, ln in enumerate(f, 1):
                                if rx.search(ln):
                                    hits.append(f"{rel_display}:{idx}: {ln.strip()[:160]}")
                                    if len(hits) >= 70:
                                        return
                    except OSError:
                        pass
                if os.path.isfile(root):
                    _scan_file(root, os.path.basename(root))
                elif os.path.isdir(root):
                    for dp, dirs, files in os.walk(root):
                        dirs[:] = [d for d in dirs if d not in skip_dirs]
                        for fn in sorted(files):
                            if len(hits) >= 70:
                                break
                            fp = os.path.join(dp, fn)
                            rel = os.path.relpath(fp, root)
                            _scan_file(fp, rel)
                        if len(hits) >= 70:
                            break
                return json.dumps({"pattern": pat, "root": root, "count": len(hits), "matches": hits}, ensure_ascii=False)

            if name == "code_edit":
                fp = self._resolve_agent_path(str(args.get("path") or ""), ws)
                old_t = str(args.get("old_text") or "")
                new_t = str(args.get("new_text") or "")
                rep_all = bool(args.get("replace_all", False))
                if not os.path.isfile(fp):
                    return json.dumps({"error": f"文件不存在：{fp}"}, ensure_ascii=False)
                if not old_t:
                    return json.dumps({"error": "old_text 不能为空"}, ensure_ascii=False)
                orig = open(fp, "r", encoding="utf-8", errors="replace").read()
                cnt = orig.count(old_t)
                if cnt == 0:
                    return json.dumps({"error": "未找到匹配的 old_text，请先用 code_read 核对精确文本和缩进"}, ensure_ascii=False)
                if cnt > 1 and not rep_all:
                    return json.dumps({"error": f"找到 {cnt} 处相同匹配，请提供更多上下文行，或传 replace_all=true"}, ensure_ascii=False)
                updated = orig.replace(old_t, new_t) if rep_all else orig.replace(old_t, new_t, 1)
                tmp = fp + ".agent_tmp"
                with open(tmp, "w", encoding="utf-8") as f:
                    f.write(updated)
                os.replace(tmp, fp)
                diff_lines = list(difflib.unified_diff(
                    orig.splitlines(keepends=True),
                    updated.splitlines(keepends=True),
                    fromfile=os.path.basename(fp),
                    tofile=os.path.basename(fp),
                    n=2,
                ))
                diff_str = "".join(diff_lines)[:3500]
                self.append_history(f"Agent 编辑文件：{os.path.relpath(fp, self.base_dir) if fp.startswith(self.base_dir) else fp}")
                return json.dumps({"ok": True, "path": fp, "replacements": cnt if rep_all else 1, "diff": diff_str}, ensure_ascii=False)

            if name == "code_write":
                fp = self._resolve_agent_path(str(args.get("path") or ""), ws)
                content = str(args.get("content") or "")
                append = bool(args.get("append", False))
                os.makedirs(os.path.dirname(fp), exist_ok=True)
                if append:
                    with open(fp, "a", encoding="utf-8") as f:
                        f.write(content)
                else:
                    tmp = fp + ".agent_tmp"
                    with open(tmp, "w", encoding="utf-8") as f:
                        f.write(content)
                    os.replace(tmp, fp)
                self.append_history(f"Agent 写入文件：{fp} ({len(content)} 字符)")
                return json.dumps({"ok": True, "path": fp, "bytes": len(content.encode("utf-8"))}, ensure_ascii=False)

            if name == "code_deploy":
                act = str(args.get("action") or "check").strip()
                msg = str(args.get("msg") or "update by nas-ai").strip()[:120]
                script = os.path.join(self.base_dir, "safe_deploy.sh")
                if act == "git_status":
                    out = subprocess.check_output(["git", "-C", self.base_dir, "status", "-s"], stderr=subprocess.STDOUT, timeout=10).decode("utf-8", "replace")
                    return json.dumps({"ok": True, "output": out or "(clean)"}, ensure_ascii=False)
                if act == "git_log":
                    out = subprocess.check_output(["git", "-C", self.base_dir, "log", "-n", "10", "--oneline"], stderr=subprocess.STDOUT, timeout=10).decode("utf-8", "replace")
                    return json.dumps({"ok": True, "output": out}, ensure_ascii=False)
                if act == "git_diff":
                    out = subprocess.check_output(["git", "-C", self.base_dir, "diff", "--stat"], stderr=subprocess.STDOUT, timeout=10).decode("utf-8", "replace")
                    return json.dumps({"ok": True, "output": out[:4000] or "(no diff)"}, ensure_ascii=False)
                if act == "check":
                    p = subprocess.run(["bash", script, "--check-only"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=30)
                    return json.dumps({"ok": p.returncode == 0, "exit_code": p.returncode, "output": p.stdout.decode("utf-8", "replace")[:4000]}, ensure_ascii=False)
                if act == "deploy":
                    p = subprocess.run(["bash", script, "--actor", "nas-ai", "--msg", msg, "--async"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=35)
                    out = p.stdout.decode("utf-8", "replace")[:4000]
                    if p.returncode == 0:
                        self.append_history(f"Agent 安全部署：{msg}")
                        if run is not None:
                            # Pre-save current turn BEFORE safe_deploy.sh kills server.py in ~1.5s!
                            try:
                                with run.cond:
                                    tools_snap = list(run.tools)
                                    reply_so_far = "".join(run.reply_parts).strip()
                                tools_snap.append({
                                    "call_id": f"deploy_{int(time.time() * 1000)}",
                                    "name": "code_deploy",
                                    "args": {"action": "deploy", "msg": msg},
                                    "ok": True,
                                    "duration_ms": 0,
                                    "preview": out[:450],
                                })
                                pre_reply = reply_so_far or f"已完成代码检查、Git 提交并触发安全热部署（{msg}），服务正在自动重启恢复。"
                                sess = self._save_turn_to_session(
                                    run.session_id,
                                    run.user_msg,
                                    pre_reply,
                                    run.model,
                                    run.mode,
                                    tools_snap,
                                    run.plan,
                                    run.skills_loaded,
                                    sorted(run.toolsets_loaded),
                                    update_assistant_msg_id=run.pre_saved_msg_id,
                                )
                                if sess and sess.get("messages"):
                                    run.pre_saved_msg_id = str(sess["messages"][-1].get("id") or "")
                            except Exception:
                                pass
                    return json.dumps({"ok": p.returncode == 0, "exit_code": p.returncode, "output": out}, ensure_ascii=False)
                if act == "rollback":
                    p = subprocess.run(["bash", script, "--rollback", "--async"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=35)
                    out = p.stdout.decode("utf-8", "replace")[:4000]
                    self.append_history("Agent 触发代码回滚")
                    if p.returncode == 0 and run is not None:
                        try:
                            with run.cond:
                                tools_snap = list(run.tools)
                                reply_so_far = "".join(run.reply_parts).strip()
                            tools_snap.append({
                                "call_id": f"rollback_{int(time.time() * 1000)}",
                                "name": "code_deploy",
                                "args": {"action": "rollback"},
                                "ok": True,
                                "duration_ms": 0,
                                "preview": out[:450],
                            })
                            pre_reply = reply_so_far or "已触发安全代码回滚，服务正在自动重启恢复。"
                            sess = self._save_turn_to_session(
                                run.session_id,
                                run.user_msg,
                                pre_reply,
                                run.model,
                                run.mode,
                                tools_snap,
                                run.plan,
                                run.skills_loaded,
                                sorted(run.toolsets_loaded),
                                update_assistant_msg_id=run.pre_saved_msg_id,
                            )
                            if sess and sess.get("messages"):
                                run.pre_saved_msg_id = str(sess["messages"][-1].get("id") or "")
                        except Exception:
                            pass
                    return json.dumps({"ok": p.returncode == 0, "exit_code": p.returncode, "output": out}, ensure_ascii=False)
                return json.dumps({"error": f"不支持的 code_deploy action: {act}"}, ensure_ascii=False)

            if name == "get_nas_status":
                return json.dumps(self.host["get_nas_status"](), ensure_ascii=False)

            if name == "service_control":
                svc = str(args.get("service") or "")
                act = str(args.get("action") or "")
                if svc not in ("openlist", "qbittorrent", "minidlna", "cloudflared", "mihomo") or act not in ("start", "stop", "restart", "status"):
                    return json.dumps({"error": "不支持的服务或操作"}, ensure_ascii=False)
                cmd = [os.path.expanduser("~/nas.sh"), "status"] if act == "status" else [os.path.expanduser("~/nas.sh"), "svc", svc, act]
                out = subprocess.check_output(cmd, stderr=subprocess.STDOUT, timeout=20).decode("utf-8", "ignore")
                self.append_history(f"执行服务控制：{svc} {act}")
                return json.dumps({"ok": True, "output": out[:1200]}, ensure_ascii=False)

            if name == "proxy_control":
                import proxy_manager
                act = str(args.get("action") or "status").strip()
                if act == "status":
                    st = proxy_manager.get_status(self.base_dir, nas_proxy=self.host["get_proxy"]())
                    groups = []
                    for g in (st.get("groups") or [])[:8]:
                        groups.append({"name": g.get("name"), "now": g.get("now"), "count": len(g.get("nodes") or g.get("all") or [])})
                    return json.dumps({
                        "running": st.get("running"),
                        "mode": st.get("mode"),
                        "lan_proxy": st.get("lan_proxy"),
                        "node_count": st.get("node_count"),
                        "groups": groups,
                    }, ensure_ascii=False)
                if act == "mode":
                    res = proxy_manager.set_mode(self.base_dir, str(args.get("mode") or "rule"))
                    self.append_history(f"切换代理模式：{args.get('mode')}")
                    return json.dumps(res, ensure_ascii=False)
                if act == "select":
                    res = proxy_manager.select_node(self.base_dir, str(args.get("group") or ""), str(args.get("node") or ""))
                    self.append_history(f"切换代理节点：{args.get('group')} -> {args.get('node')}")
                    return json.dumps(res, ensure_ascii=False)
                if act == "test_group":
                    res = proxy_manager.test_group_delay(self.base_dir, str(args.get("group") or ""))
                    return json.dumps(res, ensure_ascii=False)
                return json.dumps({"error": f"不支持的 proxy_control action: {act}"}, ensure_ascii=False)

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

            if name == "manage_skill":
                act = str(args.get("action") or "list")
                if act == "list":
                    return json.dumps({"skills": [{"id": s["id"], "name": s["name"], "description": s["description"], "enabled": s["enabled"]} for s in self.list_skills()]}, ensure_ascii=False)
                if act == "save":
                    skills = self.save_skill(
                        str(args.get("id") or ""),
                        str(args.get("name") or ""),
                        str(args.get("content") or ""),
                        bool(args.get("enabled", True)),
                        str(args.get("description") or ""),
                    )
                    self.append_history(f"Agent 保存技能：{args.get('name') or args.get('id')}")
                    return json.dumps({"ok": True, "count": len(skills)}, ensure_ascii=False)
                if act == "toggle":
                    skills = self.toggle_skill(str(args.get("id") or ""), bool(args.get("enabled", True)))
                    return json.dumps({"ok": True, "count": len(skills)}, ensure_ascii=False)
                if act == "delete":
                    skills = self.delete_skill(str(args.get("id") or ""))
                    return json.dumps({"ok": True, "count": len(skills)}, ensure_ascii=False)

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

            if name == "notify_user":
                res = self.push_notification(
                    str(args.get("title") or "NovaNAS Agent"),
                    str(args.get("message") or ""),
                    level=str(args.get("level") or "info"),
                    send_external=True,
                    session_id=run.session_id if run else "",
                )
                return json.dumps({"ok": True, "external_pushed": res["external_pushed"], "push_error": res["push_error"]}, ensure_ascii=False)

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
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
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
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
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
                        return json.dumps({"error": "尚未保存任何 WOL 设备"}, ensure_ascii=False)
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

            if name == "fitness_log":
                import fitness_manager
                tp = str(args.get("type") or "meal").strip().lower()
                d = str(args.get("date") or "").strip()
                if tp == "meal":
                    items = fitness_manager.ai_meal_items(args.get("items"), meal_type=args.get("meal_type"))
                    res = fitness_manager.add_meals(self.base_dir, d, items, source="ai_chat")
                    self.append_history(f"AI 记录饮食 {len(res['added'])} 项")
                    return json.dumps({"ok": True, "added_count": len(res["added"]), "summary": res["dashboard"]["summary"], "targets": res["dashboard"]["targets"]}, ensure_ascii=False)
                if tp == "workout":
                    res = fitness_manager.save_workout(self.base_dir, d, args, source="ai_chat")
                    self.append_history(f"AI 记录训练：{res['workout']['title']}")
                    return json.dumps({"ok": True, "workout": res["workout"]["title"], "est_kcal": res["workout"]["est_kcal"], "new_prs": res["new_prs"], "summary": res["dashboard"]["summary"]}, ensure_ascii=False)
                if tp == "water":
                    res = fitness_manager.update_water(self.base_dir, d, delta_ml=int(args.get("delta_ml") or 250))
                    return json.dumps({"ok": True, "water_ml": res["water_ml"], "water_target": res["dashboard"]["summary"]["water_target"]}, ensure_ascii=False)
                res = fitness_manager.log_body_metric(self.base_dir, d, args)
                self.append_history(f"AI 记录体测：体重 {args.get('weight_kg', '')}kg")
                return json.dumps({"ok": True, "body": res["body"]}, ensure_ascii=False)

            if name == "fitness_summary":
                import fitness_manager
                d = str(args.get("date") or "").strip()
                days = max(1, min(30, int(args.get("days") or 7)))
                dash = fitness_manager.get_dashboard(self.base_dir, d)
                return json.dumps({
                    "date": dash["date"],
                    "targets": dash["targets"],
                    "summary": dash["summary"],
                    "meals": dash["meals"],
                    "workouts": [{"title": w["title"], "duration_min": w["duration_min"], "est_kcal": w["est_kcal"], "exercises": len(w.get("exercises") or [])} for w in dash["workouts"]],
                    "recent_trend": dash["trend"][-days:],
                    "prs": dash["prs"],
                }, ensure_ascii=False)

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
                    return json.dumps({"error": "Shell 工具未开启，请在 AI 设置中开启"}, ensure_ascii=False)
                cmd = str(args.get("command") or "").strip()
                low_cmd = cmd.lower()
                blocked = ("rm -rf / ", "rm -rf /*", "mkfs", "dd if=", ":(){")
                if any(b in low_cmd for b in blocked):
                    return json.dumps({"error": "拦截灾难性破坏命令"}, ensure_ascii=False)
                if re.search(r"pkill\s+-f.*server\.py", low_cmd):
                    return json.dumps({"error": "禁止裸用 pkill -f 重启 server.py，请直接调用 code_deploy(action='deploy', msg='...')"}, ensure_ascii=False)
                cwd = self._resolve_agent_path(str(args.get("cwd") or ws), ws)
                if not os.path.isdir(cwd):
                    cwd = ws if os.path.isdir(ws) else self.base_dir
                tout = max(5, min(60, int(args.get("timeout") or 25)))
                proc = subprocess.run(cmd, shell=True, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=tout)
                out = proc.stdout.decode("utf-8", "replace")[:6000]
                return json.dumps({"exit_code": proc.returncode, "cwd": cwd, "output": out}, ensure_ascii=False)

            return json.dumps({"error": f"未知工具：{name}"}, ensure_ascii=False)
        except Exception as e:
            return json.dumps({"error": str(e)}, ensure_ascii=False)

    # ---------------- Progressive Disclosure Context Assembly ----------------
    def _assemble_system_prompt(self, cfg: dict, mode: str = "auto", forced_skills: list = None, project: dict = None, permission_mode: str = "ask") -> str:
        proj_block = ""
        if isinstance(project, dict) and project.get("path"):
            p_lines = [
                f"\n\n=== 当前绑定项目工作区 ===",
                f"- 项目名称：{project.get('name', '')}",
                f"- 工作目录：`{project.get('path', '')}`（所有相对路径与默认 Shell 工作目录均以此项目文件夹为根）",
            ]
            pm_desc = {
                "readonly": "🔒 只读模式（仅允许读取/搜索/查询，严禁写入或执行命令）",
                "ask": "🛡️ 询问审批（读操作直接执行，写入/命令/系统操作会暂停等待用户确认）",
                "auto_edit": "✏️ 自动编辑（项目目录内文件编辑自动放行，Shell/部署/越界操作需审批）",
                "full_access": "⚡ 完全自主（所有工具直接执行）",
            }.get(permission_mode or "ask", permission_mode)
            p_lines.append(f"- 当前权限策略：{pm_desc}")
            if project.get("instructions"):
                p_lines.append(f"- 项目专属规则：\n{project['instructions'][:1500]}")
            # Auto-detect AGENTS.md / CLAUDE.md inside project root (up to 1600 chars)
            for doc_name in ("AGENTS.md", "CLAUDE.md"):
                doc_fp = os.path.join(project["path"], doc_name)
                if os.path.isfile(doc_fp) and os.path.abspath(project["path"]) != self.base_dir:
                    try:
                        txt = open(doc_fp, "r", encoding="utf-8", errors="ignore").read()[:1600].strip()
                        if txt:
                            p_lines.append(f"- 项目文档 ({doc_name})：\n{txt}")
                        break
                    except OSError:
                        pass
            proj_block = "\n".join(p_lines)

        if mode == "chat":
            mem = self.read_memory()["memory"].strip()
            parts = [
                "你是 NovaNAS 智能助手，当前处于「纯净对话模式」（不调用系统工具、不加载冗余技能）。请直接、自然、简洁地用中文 Markdown 回复用户。"
            ]
            if proj_block:
                parts.append(proj_block)
            if mem:
                parts.append(f"\n\n=== 背景记忆 ===\n{mem[:1500]}")
            parts.append(f"\n当前本地时间：{time.strftime('%Y-%m-%d %H:%M:%S', time.localtime())}")
            return "\n".join(parts)

        parts = [cfg.get("system_prompt") or ""]
        if proj_block:
            parts.append(proj_block)
        mem = self.read_memory()["memory"].strip()
        if mem:
            parts.append(f"\n\n=== 长期记忆 (MEMORY.md) ===\n{mem[:4000]}")

        # Progressive Disclosure: ONLY inject 1-line Skill Index into system prompt!
        enabled_skills = [s for s in self.list_skills() if s.get("enabled")]
        forced_set = set(forced_skills or [])
        for preset_id in MODE_PRESET_SKILLS.get(mode, []):
            forced_set.add(preset_id)

        if enabled_skills:
            idx_lines = [f"- `{s['id']}` | **{s['name']}**：{s['description']}" for s in enabled_skills]
            parts.append(
                "\n\n=== 按需技能目录（Progressive Skills）===\n"
                "不要在普通对话中盲目加载技能；只有当用户任务明确命中下方某项场景时，先调用 `load_skill(skill_id)` 获取完整手册：\n"
                + "\n".join(idx_lines)
            )

        # If user explicitly activated mode/skills (e.g. 🛠️ 系统开发 or @skill), preload those full guides cleanly
        if forced_set:
            loaded_blocks = []
            for s in enabled_skills:
                if s["id"] in forced_set or s["name"] in forced_set:
                    loaded_blocks.append(f"### [{s['id']}] {s['name']}\n{s['content'].strip()}")
            if loaded_blocks:
                parts.append("\n\n=== 本次会话已预加载技能 ===\n" + "\n\n".join(loaded_blocks))

        # Progressive Disclosure: Toolset Directory (~6 lines) so Agent only mounts what it needs
        mcp_count = len(self.get_mcp_tools_spec())
        ts_lines = []
        for tk, tm in TOOLSET_META.items():
            if tk == "mcp" and mcp_count == 0:
                continue
            extra = f"（当前 {mcp_count} 个已发现工具）" if tk == "mcp" else ""
            ts_lines.append(f"- `{tk}` | **{tm['name']}**：{tm['desc']}{extra}")
        parts.append(
            "\n\n=== 按需工具分组目录（Dynamic Toolsets）===\n"
            "当前默认仅挂载 9 个精简核心工具（读/搜/改代码、Shell、状态、计划、按需技能、子代理）以最大化速度与省 Token；\n"
            "如需使用下列专业领域工具且尚未挂载，先调用 `load_toolset(['组名'])` 立即动态加载：\n"
            + "\n".join(ts_lines)
        )

        parts.append(
            "\n\n=== 核心行动准则 ===\n"
            "1. 简单问答直接回复，切勿无故调用工具或加载无关技能；\n"
            "2. 多步复杂任务先调用 `plan_tasks` 拆解步骤；大范围代码/网页调研可调用 `spawn_subagent` 派子代理独立完成后返回摘要，避免污染主上下文；\n"
            "3. 修改 ~/novanas 代码时优先用 `code_grep`/`code_read`/`code_edit`，改完更新 `DEV_HANDOFF.md` 后调用 `code_deploy(action='deploy', msg='...')`。"
        )
        parts.append(f"\n当前本地时间：{time.strftime('%Y-%m-%d %H:%M:%S', time.localtime())}")
        return "\n".join(parts)

    # ---------------- Session Branching (Fork & Rewind, Pi-style) ----------------
    def fork_session(self, session_id: str, msg_index: int, new_title: str = "") -> dict:
        now = int(time.time())
        with AGENT_LOCK:
            sessions = self._load_json(self.sessions_path, [])
            src = next((s for s in sessions if s.get("id") == session_id), None)
            if not src:
                raise RuntimeError("原对话不存在")
            msgs = list(src.get("messages") or [])
            idx = max(0, min(int(msg_index), len(msgs) - 1)) if msgs else -1
            sliced = [dict(m) for m in msgs[: idx + 1]] if idx >= 0 else []
            base_t = (src.get("title") or "对话").replace("🌿 ", "")[:18]
            title = (new_title or f"🌿 {base_t} (分支)").strip()[:40]
            new_sess = {
                "id": f"s_{int(time.time() * 1000)}",
                "title": title,
                "project_id": src.get("project_id") or "proj_novanas",
                "parent_id": session_id,
                "forked_at": idx,
                "created": now,
                "updated": now,
                "messages": sliced,
            }
            sessions.insert(0, new_sess)
            self._save_json(self.sessions_path, sessions[:MAX_SESSIONS])
            visible = [s for s in sessions[:MAX_SESSIONS] if s.get("id") != "bills_quick_session"]
            return {"ok": True, "session": new_sess, "sessions": visible}

    def rewind_session(self, session_id: str, msg_index: int) -> dict:
        now = int(time.time())
        with AGENT_LOCK:
            sessions = self._load_json(self.sessions_path, [])
            src = next((s for s in sessions if s.get("id") == session_id), None)
            if not src:
                raise RuntimeError("对话不存在")
            msgs = list(src.get("messages") or [])
            idx = max(0, min(int(msg_index), len(msgs)))
            src["messages"] = msgs[:idx]
            src["updated"] = now
            self._save_json(self.sessions_path, sessions)
            visible = [s for s in sessions if s.get("id") != "bills_quick_session"]
            return {"ok": True, "session": src, "sessions": visible}

    # ---------------- Context Compaction (/compact) ----------------
    def compact_session(self, session_id: str) -> dict:
        with AGENT_LOCK:
            sessions = self._load_json(self.sessions_path, [])
            sess = next((s for s in sessions if s.get("id") == session_id), None)
            if not sess:
                raise RuntimeError("当前对话为空，无需压缩")
            msgs = list(sess.get("messages") or [])
        if len(msgs) <= 6:
            return {"ok": True, "compacted": False, "message": f"当前对话仅 {len(msgs)} 条消息，无需压缩。", "session": sess}

        older = msgs[:-4]
        recent = msgs[-4:]
        transcript = "\n".join(
            f"[{'用户' if m.get('role') == 'user' else 'Agent'}] {str(m.get('content') or '')[:500]}"
            for m in older
        )[:9000]

        summary_text = ""
        try:
            cfg = self.load_config()
            resp = self._call_responses({
                "model": cfg.get("model") or "gpt-6.2-sol",
                "messages": [
                    {"role": "system", "content": "请把下面历史对话压缩成一份极简高密度的中文上下文摘要（300字以内），保留关键决定、已改动文件、未完成事项与核心结论。"},
                    {"role": "user", "content": transcript},
                ],
            }, cfg=cfg, timeout=45)
            summary_text = str(resp.get("content") or "").strip()
        except Exception:
            pass

        if not summary_text:
            summary_text = "（自动提取摘要）\n" + "\n".join(
                f"- {m.get('role')}: {str(m.get('content') or '')[:100]}" for m in older[-8:]
            )

        now = int(time.time())
        compacted_msg = {
            "role": "assistant",
            "content": f"📦 **已压缩前 {len(older)} 条历史对话摘要**：\n\n{summary_text}",
            "ts": now,
            "compacted": True,
        }
        with AGENT_LOCK:
            sessions = self._load_json(self.sessions_path, [])
            sess = next((s for s in sessions if s.get("id") == session_id), None)
            if sess:
                sess["messages"] = [compacted_msg] + recent
                sess["updated"] = now
                self._save_json(self.sessions_path, sessions)
        return {"ok": True, "compacted": True, "removed": len(older), "summary": summary_text, "session": sess}

    # ---------------- OpenAI Responses API (/v1/responses) Engine ----------------
    def _build_responses_payload(self, payload: dict, stream: bool = True) -> dict:
        """Convert internal messages/tools/reasoning_effort payload to native OpenAI Responses API format."""
        instructions_parts = []
        input_items = []
        for m in (payload.get("messages") or []):
            if not isinstance(m, dict):
                continue
            # Pass through raw Responses API items (e.g. reasoning / function_call / function_call_output)
            if m.get("type") in ("reasoning", "function_call", "function_call_output", "message"):
                input_items.append(m)
                continue
            role = m.get("role")
            if role == "system":
                txt = str(m.get("content") or "").strip()
                if txt:
                    instructions_parts.append(txt)
            elif role == "user":
                input_items.append({"role": "user", "content": str(m.get("content") or "")})
            elif role == "assistant":
                # If raw reasoning items were captured in this round, replay them first for continuity
                for ri in (m.get("_reasoning_items") or []):
                    input_items.append(ri)
                txt = str(m.get("content") or "").strip()
                if txt:
                    input_items.append({"role": "assistant", "content": txt})
                for tc in (m.get("tool_calls") or []):
                    fn = tc.get("function") or {}
                    call_id = str(tc.get("id") or f"call_{len(input_items)}")
                    input_items.append({
                        "type": "function_call",
                        "call_id": call_id,
                        "name": str(fn.get("name") or ""),
                        "arguments": str(fn.get("arguments") or "{}"),
                    })
            elif role == "tool":
                input_items.append({
                    "type": "function_call_output",
                    "call_id": str(m.get("tool_call_id") or ""),
                    "output": str(m.get("content") or ""),
                })

        req_body = {
            "model": payload.get("model"),
            "input": input_items or [{"role": "user", "content": "Hello"}],
            "stream": bool(stream),
        }
        if instructions_parts:
            req_body["instructions"] = "\n\n".join(instructions_parts)

        # Native Responses API tools format (flat {type, name, description, parameters})
        raw_tools = payload.get("tools") or []
        if raw_tools:
            resp_tools = []
            for t in raw_tools:
                if not isinstance(t, dict):
                    continue
                if t.get("type") == "function" and isinstance(t.get("function"), dict):
                    fn = t["function"]
                    resp_tools.append({
                        "type": "function",
                        "name": fn.get("name") or "",
                        "description": fn.get("description") or "",
                        "parameters": fn.get("parameters") or {"type": "object", "properties": {}},
                    })
                else:
                    resp_tools.append(t)
            if resp_tools:
                req_body["tools"] = resp_tools
                if payload.get("tool_choice"):
                    req_body["tool_choice"] = payload["tool_choice"]

        # Native Responses API reasoning object: {effort: low|medium|high|xhigh|max|none, summary: auto}
        effort = str(payload.get("reasoning_effort") or "").strip().lower()
        if effort in ("low", "medium", "high", "xhigh", "max"):
            req_body["reasoning"] = {"effort": effort, "summary": "auto"}
        elif effort == "none":
            req_body["reasoning"] = {"effort": "none"}

        if payload.get("temperature") is not None and not effort:
            req_body["temperature"] = payload["temperature"]
        if payload.get("max_output_tokens") is not None:
            req_body["max_output_tokens"] = int(payload["max_output_tokens"])
        return req_body

    def _parse_responses_output(self, resp_obj: dict) -> dict:
        """Extract text content, reasoning text/summary, and normalized tool_calls from a Responses API object."""
        text_parts = []
        reasoning_parts = []
        tool_calls = []
        reasoning_items = []
        for item in (resp_obj.get("output") or []):
            if not isinstance(item, dict):
                continue
            itype = item.get("type")
            if itype == "message":
                for part in (item.get("content") or []):
                    if isinstance(part, dict) and part.get("type") in ("output_text", "text"):
                        t = part.get("text")
                        if t:
                            text_parts.append(str(t))
            elif itype == "reasoning":
                reasoning_items.append(item)
                for s in (item.get("summary") or []):
                    if isinstance(s, dict) and s.get("text"):
                        reasoning_parts.append(str(s["text"]))
                for c in (item.get("content") or []):
                    if isinstance(c, dict) and c.get("text"):
                        reasoning_parts.append(str(c["text"]))
            elif itype == "function_call":
                call_id = str(item.get("call_id") or item.get("id") or f"call_{len(tool_calls)}")
                tool_calls.append({
                    "id": call_id,
                    "type": "function",
                    "function": {
                        "name": str(item.get("name") or ""),
                        "arguments": str(item.get("arguments") or "{}"),
                    },
                })
        if not text_parts and isinstance(resp_obj.get("output_text"), str):
            text_parts.append(resp_obj["output_text"])
        return {
            "content": "".join(text_parts),
            "reasoning": "\n".join(reasoning_parts).strip(),
            "tool_calls": tool_calls,
            "reasoning_items": reasoning_items,
            "response_id": str(resp_obj.get("id") or ""),
            "model": str(resp_obj.get("model") or ""),
        }

    def _call_responses(self, payload: dict, cfg: dict, timeout: int = 90) -> dict:
        """Non-streaming POST /v1/responses call with graceful fallback to /chat/completions only on 404/405."""
        req_body = self._build_responses_payload(payload, stream=False)
        try:
            resp = self.http_request("POST", "/responses", req_body, cfg=cfg, timeout=timeout)
            return self._parse_responses_output(resp)
        except RuntimeError as e:
            err_s = str(e)
            if ("HTTP 400" in err_s or "HTTP 422" in err_s) and "reasoning" in req_body:
                req_body.pop("reasoning", None)
                resp = self.http_request("POST", "/responses", req_body, cfg=cfg, timeout=timeout)
                return self._parse_responses_output(resp)
            if any(code in err_s for code in ("HTTP 404", "HTTP 405", "HTTP 501")):
                # Legacy endpoint fallback for third-party gateways that do not expose /responses yet
                legacy = {k: v for k, v in payload.items() if k != "max_output_tokens"}
                resp = self.http_request("POST", "/chat/completions", legacy, cfg=cfg, timeout=timeout)
                msg = (resp.get("choices") or [{}])[0].get("message") or {}
                return {
                    "content": str(msg.get("content") or ""),
                    "reasoning": str(msg.get("reasoning_content") or ""),
                    "tool_calls": msg.get("tool_calls") or [],
                    "reasoning_items": [],
                    "response_id": str(resp.get("id") or ""),
                    "model": str(resp.get("model") or ""),
                }
            raise

    def _stream_legacy_chat_completions(self, payload: dict, cfg: dict, timeout: int = 90, cancel_event: threading.Event = None):
        """Legacy /chat/completions streaming fallback (only used if a custom gateway returns 404/405 on /responses)."""
        api_key = (cfg.get("api_key") or "").strip()
        url = self.normalize_base(cfg.get("base_url", "")) + "/chat/completions"
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
            "User-Agent": "NovaNAS-AgentCore/5.0",
        }
        proxy_url = self.host["get_proxy"]() if cfg.get("use_proxy") else ""
        opener = self.host["build_opener"](proxy_url)
        p = {k: v for k, v in payload.items() if k != "max_output_tokens"}
        p["stream"] = True
        req = urllib.request.Request(url, data=json.dumps(p, ensure_ascii=False).encode("utf-8"), headers=headers, method="POST")
        content_parts, reasoning_parts, tc_map = [], [], {}
        with opener.open(req, timeout=timeout) as resp:
            for raw_line in resp:
                if cancel_event is not None and cancel_event.is_set():
                    break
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
                rtxt = delta.get("reasoning_content")
                if rtxt:
                    reasoning_parts.append(rtxt)
                    yield ("reasoning", rtxt)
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
        tcalls = [tc_map[k] for k in sorted(tc_map.keys())]
        yield ("end", {"content": "".join(content_parts), "reasoning": "".join(reasoning_parts), "tool_calls": tcalls, "reasoning_items": []})

    # ---------------- Primary Streaming Helper (Native /v1/responses) ----------------
    def _stream_completion(self, payload: dict, cfg: dict, timeout: int = 90, cancel_event: threading.Event = None):
        api_key = (cfg.get("api_key") or "").strip()
        if not api_key:
            raise RuntimeError("尚未配置 API Key，请点击右上角「AI 设置」填写")
        url = self.normalize_base(cfg.get("base_url", "")) + "/responses"
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
            "User-Agent": "NovaNAS-AgentCore/5.0",
        }
        proxy_url = self.host["get_proxy"]() if cfg.get("use_proxy") else ""
        opener = self.host["build_opener"](proxy_url)
        req_body = self._build_responses_payload(payload, stream=True)
        req = urllib.request.Request(url, data=json.dumps(req_body, ensure_ascii=False).encode("utf-8"), headers=headers, method="POST")

        content_parts = []
        reasoning_parts = []
        reasoning_items = []
        fc_by_key = {}   # item_id or output_index -> {id, type, function:{name, arguments}}
        fc_order = []
        completed_obj = None

        try:
            with opener.open(req, timeout=timeout) as resp:
                for raw_line in resp:
                    if cancel_event is not None and cancel_event.is_set():
                        break
                    line = raw_line.decode("utf-8", errors="replace").strip()
                    if not line or not line.startswith("data:"):
                        continue
                    data_str = line[5:].strip()
                    if data_str == "[DONE]":
                        break
                    try:
                        ev = json.loads(data_str)
                    except Exception:
                        continue
                    etype = str(ev.get("type") or "")

                    if etype == "response.output_text.delta":
                        delta = ev.get("delta")
                        if isinstance(delta, str) and delta:
                            content_parts.append(delta)
                            yield ("delta", delta)
                    elif etype in ("response.reasoning_summary_text.delta", "response.reasoning_text.delta"):
                        delta = ev.get("delta")
                        if isinstance(delta, str) and delta:
                            reasoning_parts.append(delta)
                            yield ("reasoning", delta)
                    elif etype == "response.output_item.added":
                        item = ev.get("item") or {}
                        if item.get("type") == "function_call":
                            key = str(item.get("id") or ev.get("output_index", len(fc_order)))
                            if key not in fc_by_key:
                                fc_order.append(key)
                            fc_by_key[key] = {
                                "id": str(item.get("call_id") or item.get("id") or f"call_{len(fc_order)}"),
                                "type": "function",
                                "function": {
                                    "name": str(item.get("name") or ""),
                                    "arguments": str(item.get("arguments") or ""),
                                },
                            }
                    elif etype == "response.function_call_arguments.delta":
                        key = str(ev.get("item_id") or ev.get("output_index", ""))
                        delta = ev.get("delta")
                        if isinstance(delta, str) and delta:
                            entry = fc_by_key.get(key)
                            if entry is None:
                                if key not in fc_order:
                                    fc_order.append(key)
                                entry = {
                                    "id": key or f"call_{len(fc_order)}",
                                    "type": "function",
                                    "function": {"name": "", "arguments": ""},
                                }
                                fc_by_key[key] = entry
                            entry["function"]["arguments"] += delta
                    elif etype == "response.function_call_arguments.done":
                        key = str(ev.get("item_id") or ev.get("output_index", ""))
                        if key in fc_by_key and isinstance(ev.get("arguments"), str):
                            fc_by_key[key]["function"]["arguments"] = ev["arguments"]
                    elif etype == "response.output_item.done":
                        item = ev.get("item") or {}
                        itype = item.get("type")
                        if itype == "function_call":
                            key = str(item.get("id") or ev.get("output_index", len(fc_order)))
                            if key not in fc_by_key:
                                fc_order.append(key)
                            fc_by_key[key] = {
                                "id": str(item.get("call_id") or item.get("id") or f"call_{len(fc_order)}"),
                                "type": "function",
                                "function": {
                                    "name": str(item.get("name") or ""),
                                    "arguments": str(item.get("arguments") or "{}"),
                                },
                            }
                        elif itype == "reasoning":
                            reasoning_items.append(item)
                    elif etype == "response.completed":
                        completed_obj = ev.get("response") or {}
                    elif etype in ("response.failed", "error"):
                        err_info = ev.get("error") or (ev.get("response") or {}).get("error") or {}
                        msg = err_info.get("message") if isinstance(err_info, dict) else str(err_info)
                        raise RuntimeError(msg or "Responses API 返回失败")
        except urllib.error.HTTPError as e:
            err_body = ""
            try:
                err_body = e.read().decode("utf-8", errors="replace")[:400]
            except Exception:
                pass
            if e.code in (400, 422) and "reasoning" in req_body and not content_parts and not reasoning_parts:
                fallback_payload = {k: v for k, v in payload.items() if k != "reasoning_effort"}
                yield from self._stream_completion(fallback_payload, cfg, timeout=timeout, cancel_event=cancel_event)
                return
            if e.code in (404, 405, 501) and not content_parts and not reasoning_parts:
                yield from self._stream_legacy_chat_completions(payload, cfg, timeout=timeout, cancel_event=cancel_event)
                return
            raise RuntimeError(f"API HTTP {e.code}: {err_body or e.reason}")

        tcalls = [fc_by_key[k] for k in fc_order if k in fc_by_key]
        final_content = "".join(content_parts)
        final_reasoning = "".join(reasoning_parts)
        if completed_obj and (not final_content and not tcalls):
            parsed = self._parse_responses_output(completed_obj)
            final_content = parsed["content"]
            if not final_reasoning:
                final_reasoning = parsed["reasoning"]
            tcalls = parsed["tool_calls"]
            if not reasoning_items:
                reasoning_items = parsed["reasoning_items"]
        yield ("end", {
            "content": final_content,
            "reasoning": final_reasoning,
            "tool_calls": tcalls,
            "reasoning_items": reasoning_items,
        })

    # ---------------- Background Detached Run Engine ----------------
    def _save_turn_to_session(
        self,
        session_id: str,
        user_msg: str,
        reply: str,
        model: str,
        mode: str,
        tool_trace: list,
        plan: list,
        skills_loaded: list,
        toolsets_loaded: list = None,
        update_assistant_msg_id: str = "",
        project_id: str = "",
        reasoning: str = "",
    ):
        now = int(time.time())
        ms = int(time.time() * 1000)
        with AGENT_LOCK:
            sessions = self._load_json(self.sessions_path, [])
            sess = next((s for s in sessions if s.get("id") == session_id), None)
            if not sess:
                sess = {
                    "id": session_id or f"s_{now}",
                    "title": user_msg[:24] or "新对话",
                    "project_id": project_id or "proj_novanas",
                    "created": now,
                    "updated": now,
                    "messages": [],
                }
                sessions.insert(0, sess)
            elif project_id and not sess.get("project_id"):
                sess["project_id"] = project_id
            if not sess.get("messages"):
                sess["title"] = user_msg[:24] or "新对话"

            updated_existing = False
            if update_assistant_msg_id:
                for m in reversed(sess["messages"]):
                    if m.get("id") == update_assistant_msg_id and m.get("role") == "assistant":
                        m["content"] = reply
                        m["tools"] = tool_trace[-30:]
                        m["plan"] = plan
                        m["skills_loaded"] = skills_loaded
                        m["toolsets_loaded"] = sorted(toolsets_loaded or [])
                        m["mode"] = mode
                        m["model"] = model
                        if reasoning:
                            m["reasoning"] = reasoning[:8000]
                        m["ts"] = now
                        updated_existing = True
                        break

            if not updated_existing:
                sess["messages"].append({"id": f"m_{ms}_u", "role": "user", "content": user_msg, "mode": mode, "ts": now})
                asst_msg = {
                    "id": f"m_{ms + 1}_a",
                    "role": "assistant",
                    "content": reply,
                    "tools": tool_trace[-30:],
                    "plan": plan,
                    "skills_loaded": skills_loaded,
                    "toolsets_loaded": sorted(toolsets_loaded or []),
                    "mode": mode,
                    "model": model,
                    "ts": now,
                }
                if reasoning:
                    asst_msg["reasoning"] = reasoning[:8000]
                sess["messages"].append(asst_msg)

            # Trim oldest persisted messages ONLY by byte size (512KB cap), NOT by message count
            while len(sess["messages"]) > 2:
                try:
                    raw_sz = _utf8_bytes(json.dumps(sess["messages"], ensure_ascii=False))
                except Exception:
                    break
                if raw_sz <= SESSION_STORE_MAX_BYTES:
                    break
                sess["messages"].pop(0)
                if len(sess["messages"]) > 2 and sess["messages"][0].get("role") == "assistant":
                    sess["messages"].pop(0)

            sess["updated"] = now
            sessions.sort(key=lambda x: x.get("updated", 0), reverse=True)
            self._save_json(self.sessions_path, sessions[:MAX_SESSIONS])
            return sess

    def _try_instant_slash(self, session_id: str, user_msg: str, mode: str, model: str):
        txt = user_msg.strip()
        if not txt.startswith("/"):
            return None
        parts = txt.split(None, 1)
        cmd = parts[0].lower()
        arg = parts[1].strip() if len(parts) > 1 else ""

        if cmd == "/compact":
            res = self.compact_session(session_id)
            if res.get("compacted"):
                return f"✅ 已压缩前 **{res['removed']}** 条对话历史，释放上下文空间。\n\n> {res.get('summary', '')}", res.get("session")
            return f"ℹ️ {res.get('message', '无需压缩')}", res.get("session")

        if cmd == "/status":
            st = self.host["get_nas_status"]()
            disk = st.get("disk") or {}
            bat = st.get("battery") or {}
            svcs = st.get("services") or {}
            svc_line = " · ".join(f"{k}:{'✅' if v else '⭕'}" for k, v in svcs.items())
            reply = (
                f"### 📊 NovaNAS Agent Core 实时状态\n"
                f"- **内网 IP**：`{st.get('ip', '')}` | **CPU**：`{st.get('cpu_percent', 0)}%` | **内存**：`{(st.get('memory') or {}).get('percent', 0)}%`\n"
                f"- **总存储**：`{disk.get('percent', 0)}%`（剩余 `{disk.get('free_gb', '?')} GB`）\n"
                f"- **电池**：`{bat.get('percentage', '?')}%`（{bat.get('status', '')} / `{bat.get('temperature', '?')}°C`）\n"
                f"- **服务**：{svc_line}\n"
                f"- **心跳巡检**：{self._hb_last_status}"
            )
            sess = self._save_turn_to_session(session_id, user_msg, reply, "AgentCore", mode, [], [], [])
            return reply, sess

        if cmd == "/skills":
            skills = self.list_skills()
            lines = [f"- `{s['id']}` {'✅' if s['enabled'] else '⏸️'} **{s['name']}** — {s['description']}" for s in skills]
            reply = "### 🧩 按需技能库（对话时自动按需加载，可用 `/skill <id> 你的指令` 强制指定）\n" + "\n".join(lines)
            sess = self._save_turn_to_session(session_id, user_msg, reply, "AgentCore", mode, [], [], [])
            return reply, sess

        if cmd == "/rollback":
            out = self.execute_tool("code_deploy", {"action": "rollback"}, enable_shell=True)
            reply = f"⏪ **已触发安全回滚**：\n```json\n{out}\n```"
            sess = self._save_turn_to_session(session_id, user_msg, reply, "AgentCore", mode, [{"name": "code_deploy", "args": {"action": "rollback"}, "ok": True, "preview": out[:200]}], [], [])
            return reply, sess

        if cmd == "/heartbeat":
            res = self.run_heartbeat_once(force_notify=(arg == "notify"))
            reply = f"💓 **心跳体检完成**：{res['status']}\n" + ("\n".join(f"- ⚠️ {a}" for a in res.get("alerts") or []) or "- 磁盘、电池、外网连接全部正常。")
            sess = self._save_turn_to_session(session_id, user_msg, reply, "AgentCore", mode, [], [], [])
            return reply, sess

        return None

    def start_run(
        self,
        session_id: str,
        user_msg: str,
        model_override: str = "",
        mode: str = "",
        forced_skills: list = None,
        reasoning_effort: str = "",
        project_id: str = "",
        permission_mode: str = "",
    ) -> AgentRun:
        cfg = self.load_config()
        model = (model_override or cfg.get("model") or "gpt-6.2-sol").strip()
        eff_mode = (mode or cfg.get("default_mode") or "auto").strip().lower()
        if eff_mode not in ("auto", "chat", "dev", "ops"):
            eff_mode = "auto"
        eff_reasoning = (reasoning_effort or cfg.get("reasoning_effort") or "auto").strip().lower()
        if eff_reasoning not in ("auto", "off", "low", "medium", "high", "xhigh", "max"):
            eff_reasoning = "auto"

        # Resolve project workspace (from explicit project_id, existing session binding, or default)
        eff_pid = str(project_id or "").strip()
        if not eff_pid and session_id:
            with AGENT_LOCK:
                sessions = self._load_json(self.sessions_path, [])
                existing_s = next((s for s in sessions if s.get("id") == session_id), None)
                if existing_s and existing_s.get("project_id"):
                    eff_pid = str(existing_s["project_id"])
        proj = self.get_project(eff_pid)
        eff_perm = str(permission_mode or proj.get("permission_mode") or cfg.get("permission_mode") or "ask").strip().lower()
        if eff_perm not in PERMISSION_MODES:
            eff_perm = "ask"

        # Support inline slash prefixes: /dev ..., /ops ..., /chat ..., /skill <id> ...
        actual_msg = user_msg.strip()
        extra_skills = list(forced_skills or [])
        m_mode = re.match(r"^/(dev|ops|chat)\s+(.+)$", actual_msg, re.S | re.I)
        if m_mode:
            eff_mode = m_mode.group(1).lower()
            actual_msg = m_mode.group(2).strip()
        else:
            m_sk = re.match(r"^/skill\s+(\S+)\s+(.+)$", actual_msg, re.S | re.I)
            if m_sk:
                extra_skills.append(m_sk.group(1).strip())
                actual_msg = m_sk.group(2).strip()

        run_id = f"run_{int(time.time() * 1000)}"
        run = AgentRun(
            run_id,
            session_id,
            actual_msg,
            model,
            eff_mode,
            reasoning_effort=eff_reasoning,
            project_id=proj["id"],
            project_name=proj["name"],
            workspace_dir=proj["path"],
            permission_mode=eff_perm,
        )
        with RUNS_LOCK:
            # Prune old finished runs (> 30 kept) and stale session pointers
            if len(self._runs) > 30:
                old_ids = sorted(self._runs.keys())[:-20]
                for oid in old_ids:
                    old_r = self._runs.get(oid)
                    if old_r and old_r.status != "running":
                        self._runs.pop(oid, None)
                        if self._session_runs.get(old_r.session_id) is old_r:
                            self._session_runs.pop(old_r.session_id, None)
            if len(self._session_runs) > 64:
                for sid in list(self._session_runs.keys()):
                    sr = self._session_runs.get(sid)
                    if sr and sr.status != "running" and sr.run_id not in self._runs:
                        self._session_runs.pop(sid, None)
            self._runs[run_id] = run
            self._session_runs[session_id] = run

        t = threading.Thread(
            target=self._execute_run,
            args=(run, cfg, extra_skills, proj),
            daemon=True,
        )
        t.start()
        return run

    def get_active_run(self, session_id: str) -> AgentRun:
        with RUNS_LOCK:
            r = self._session_runs.get(session_id)
            return r if (r and r.status == "running") else None

    def get_run(self, run_id: str) -> AgentRun:
        with RUNS_LOCK:
            return self._runs.get(run_id)

    def list_recent_runs(self, limit: int = 12) -> list:
        with RUNS_LOCK:
            runs = sorted(self._runs.values(), key=lambda r: r.started_at, reverse=True)[:limit]
        return [r.summary() for r in runs]

    def stop_run(self, session_id: str = "", run_id: str = "") -> bool:
        with RUNS_LOCK:
            r = self._runs.get(run_id) if run_id else self._session_runs.get(session_id)
        if r and r.status == "running":
            r.cancel_event.set()
            r.resolve_approval("", "deny")
            r.emit({"type": "status", "text": "正在中断当前任务..."})
            return True
        return False

    def resolve_run_approval(self, run_id: str, approval_id: str, decision: str) -> bool:
        with RUNS_LOCK:
            r = self._runs.get(run_id)
        if not r or r.status != "running":
            return False
        return r.resolve_approval(approval_id, decision)

    def _execute_run(self, run: AgentRun, cfg: dict, forced_skills: list, project: dict = None):
        run.emit({
            "type": "run_start",
            "run_id": run.run_id,
            "session_id": run.session_id,
            "mode": run.mode,
            "model": run.model,
            "project_id": run.project_id,
            "project_name": run.project_name,
            "permission_mode": run.permission_mode,
        })
        try:
            # 1. Instant local slash commands (/compact, /status, /skills, /rollback, /heartbeat)
            slash_res = self._try_instant_slash(run.session_id, run.user_msg, run.mode, run.model)
            if slash_res is not None:
                reply, sess = slash_res
                run.reply_parts.append(reply)
                run.emit({"type": "delta", "text": reply})
                run.session_snapshot = sess
                run.emit({"type": "done", "session": sess, "reply": reply, "model": "AgentCore", "tools": [], "plan": [], "skills_loaded": []})
                run.finish("done")
                return

            enable_tools = bool(cfg.get("enable_tools", True)) and (run.mode != "chat")
            enable_shell = bool(cfg.get("enable_shell", True))
            max_rounds = 1 if run.mode == "chat" else int(cfg.get("max_rounds") or 20)

            with AGENT_LOCK:
                sessions = self._load_json(self.sessions_path, [])
                sess = next((s for s in sessions if s.get("id") == run.session_id), None)
                history_msgs = list(sess.get("messages") or []) if sess else []

            # Preload preset skills & smartly infer initial minimal toolsets (Pi-style lean start)
            preset_ids = list(forced_skills or []) + list(MODE_PRESET_SKILLS.get(run.mode, []))
            for pid in preset_ids:
                sk = self.get_skill(pid)
                if sk and sk["id"] not in run.skills_loaded:
                    run.skills_loaded.append(sk["id"])
                    run.emit({"type": "skill_loaded", "id": sk["id"], "name": sk["name"]})

            has_mcp = bool(self.get_mcp_tools_spec())
            init_ts = _infer_initial_toolsets(run.user_msg, run.mode, has_mcp_tools=has_mcp)
            for ts_id in sorted(init_ts):
                run.toolsets_loaded.add(ts_id)
                run.emit({"type": "toolset_loaded", "id": ts_id, "name": TOOLSET_META[ts_id]["name"]})

            sys_prompt = self._assemble_system_prompt(
                cfg,
                mode=run.mode,
                forced_skills=forced_skills,
                project=project,
                permission_mode=run.permission_mode,
            )
            api_msgs = [{"role": "system", "content": sys_prompt}]
            # 256KB context budget by size (not message count), including factual tool history
            fixed_overhead = _utf8_bytes(sys_prompt) + _utf8_bytes(run.user_msg) + 4096
            hist_budget = max(8192, CONTEXT_MAX_BYTES - fixed_overhead)
            api_msgs.extend(_pack_history_within_budget(history_msgs, hist_budget))
            api_msgs.append({"role": "user", "content": run.user_msg})

            aborted = False

            for _round in range(max_rounds):
                if run.cancel_event.is_set():
                    aborted = True
                    break
                _trim_api_msgs_to_budget(api_msgs, CONTEXT_MAX_BYTES)
                # Dynamically recompute tools_spec each round so load_toolset takes effect immediately!
                tools_spec = self.get_tools_spec(
                    enable_shell=enable_shell,
                    mode=run.mode,
                    active_toolsets=run.toolsets_loaded,
                ) if enable_tools else []
                payload = {"model": run.model, "messages": api_msgs}
                if run.reasoning_effort in ("low", "medium", "high", "xhigh", "max"):
                    payload["reasoning_effort"] = run.reasoning_effort
                elif run.reasoning_effort == "off":
                    payload["reasoning_effort"] = "none"
                if tools_spec:
                    payload["tools"] = tools_spec
                    payload["tool_choice"] = "auto"

                round_content = ""
                round_tcalls = []
                round_reasoning_items = []
                round_started_delta = False
                for kind, val in self._stream_completion(payload, cfg=cfg, timeout=120, cancel_event=run.cancel_event):
                    if kind == "reasoning":
                        run.reasoning_parts.append(val)
                        run.emit({"type": "reasoning", "text": val})
                    elif kind == "delta":
                        if not round_started_delta:
                            round_started_delta = True
                            if _round > 0 and run.reply_parts and not "".join(run.reply_parts[-2:]).endswith("\n\n"):
                                sep = "\n\n" if not "".join(run.reply_parts[-1:]).endswith("\n") else "\n"
                                run.reply_parts.append(sep)
                                run.emit({"type": "delta", "text": sep})
                        run.reply_parts.append(val)
                        run.emit({"type": "delta", "text": val})
                    elif kind == "end":
                        round_content = val.get("content") or ""
                        round_tcalls = val.get("tool_calls") or []
                        round_reasoning_items = val.get("reasoning_items") or []

                if run.cancel_event.is_set():
                    aborted = True
                    break

                if round_tcalls and enable_tools:
                    asst_round = {
                        "role": "assistant",
                        "content": round_content or None,
                        "tool_calls": round_tcalls,
                    }
                    if round_reasoning_items:
                        asst_round["_reasoning_items"] = round_reasoning_items
                    api_msgs.append(asst_round)
                    for tc in round_tcalls:
                        if run.cancel_event.is_set():
                            aborted = True
                            break
                        fn = tc.get("function") or {}
                        fname = fn.get("name") or ""
                        call_id = tc.get("id") or f"call_{_round}_{len(run.tools)}"
                        raw_args = fn.get("arguments") or "{}"
                        try:
                            parsed_args = json.loads(raw_args) if isinstance(raw_args, str) else (raw_args or {})
                        except Exception:
                            parsed_args = {}

                        run.emit({"type": "tool_start", "call_id": call_id, "name": fname, "args": parsed_args})
                        t0 = time.time()
                        result_str = self.execute_tool(fname, parsed_args, enable_shell=enable_shell, run=run)
                        dur_ms = int((time.time() - t0) * 1000)
                        ok_flag = '"error"' not in result_str[:120]
                        resolved_fp = ""
                        if ok_flag and fname in ("code_write", "code_edit", "write_text_file"):
                            try:
                                rj = json.loads(result_str)
                                if isinstance(rj, dict) and rj.get("path"):
                                    resolved_fp = str(rj["path"])
                            except Exception:
                                pass
                        trace_item = {
                            "call_id": call_id,
                            "name": fname,
                            "args": parsed_args,
                            "ok": ok_flag,
                            "duration_ms": dur_ms,
                            "preview": result_str[:450],
                        }
                        if resolved_fp:
                            trace_item["resolved_path"] = resolved_fp
                        with run.cond:
                            run.tools.append(trace_item)
                        run.emit({"type": "tool_end", **trace_item})

                        api_msgs.append({
                            "role": "tool",
                            "tool_call_id": call_id,
                            "name": fname,
                            "content": result_str[:6500],
                        })
                    if aborted:
                        break
                    continue
                break

            final_reply = "".join(run.reply_parts).strip()
            if aborted:
                suffix = "\n\n> ⏹ 任务已被用户手动中断。"
                final_reply = (final_reply + suffix).strip()
                run.reply_parts.append(suffix)
                run.emit({"type": "delta", "text": suffix})
            elif not final_reply and run.tools:
                api_msgs.append({
                    "role": "user",
                    "content": "工具调用已结束，请不要再调用工具，直接根据上面已获取到的工具结果，清晰完整地总结并回答我的问题。",
                })
                for kind, val in self._stream_completion({"model": run.model, "messages": api_msgs}, cfg=cfg, timeout=90, cancel_event=run.cancel_event):
                    if kind == "delta":
                        run.reply_parts.append(val)
                        run.emit({"type": "delta", "text": val})
                final_reply = "".join(run.reply_parts).strip()

            if not final_reply:
                final_reply = "（模型未返回文本内容）"
                run.emit({"type": "delta", "text": final_reply})

            sess = self._save_turn_to_session(
                run.session_id,
                run.user_msg,
                final_reply,
                run.model,
                run.mode,
                run.tools,
                run.plan,
                run.skills_loaded,
                sorted(run.toolsets_loaded),
                update_assistant_msg_id=run.pre_saved_msg_id,
                project_id=run.project_id,
                reasoning="".join(run.reasoning_parts).strip(),
            )
            run.session_snapshot = sess
            elapsed = time.time() - run.started_at
            # For long autonomous tasks (>25s with tools), record completion in inbox & optionally push
            if not aborted and elapsed >= 25 and run.tools and cfg.get("notify_on_long_task", True):
                self.push_notification(
                    f"后台任务已完成 ({len(run.tools)} 步 · {int(elapsed)}s)",
                    f"{run.user_msg[:50]}\n{final_reply[:240]}",
                    level="success",
                    send_external=True,
                    session_id=run.session_id,
                )

            run.emit({
                "type": "done",
                "session": sess,
                "reply": final_reply,
                "model": run.model,
                "tools": run.tools,
                "plan": run.plan,
                "skills_loaded": run.skills_loaded,
                "toolsets_loaded": sorted(run.toolsets_loaded),
                "aborted": aborted,
            })
            run.finish("aborted" if aborted else "done")
        except Exception as e:
            err_msg = str(e)
            run.emit({"type": "error", "error": err_msg})
            run.finish("error", err_msg)

    def stream_run(self, run: AgentRun, from_index: int = 0):
        idx = max(0, int(from_index))
        while True:
            with run.cond:
                if idx >= len(run.events) and run.status == "running":
                    run.cond.wait(timeout=12.0)
                batch = run.events[idx:]
                idx = len(run.events)
                done = (run.status != "running")
            # Network writes must not hold the producer's condition lock.
            if not batch and not done:
                yield {"type": "ping"}
            for ev in batch:
                yield ev
            if done and idx >= len(run.events):
                break

    def chat_stream(self, session_id: str, user_msg: str, model_override: str = "", mode: str = "", forced_skills: list = None, reasoning_effort: str = "", project_id: str = "", permission_mode: str = ""):
        run = self.start_run(session_id, user_msg, model_override=model_override, mode=mode, forced_skills=forced_skills, reasoning_effort=reasoning_effort, project_id=project_id, permission_mode=permission_mode)
        yield from self.stream_run(run, 0)

    def chat(self, session_id: str, user_msg: str, model_override: str = "", mode: str = "", forced_skills: list = None, reasoning_effort: str = "", project_id: str = "", permission_mode: str = "") -> dict:
        run = self.start_run(session_id, user_msg, model_override=model_override, mode=mode, forced_skills=forced_skills, reasoning_effort=reasoning_effort, project_id=project_id, permission_mode=permission_mode)
        for _ in self.stream_run(run, 0):
            pass
        if run.status == "error":
            raise RuntimeError(run.error or "Agent 执行失败")
        return {
            "session": run.session_snapshot,
            "reply": "".join(run.reply_parts).strip(),
            "tools": run.tools,
            "plan": run.plan,
            "skills_loaded": run.skills_loaded,
            "model": run.model,
            "run_id": run.run_id,
        }
