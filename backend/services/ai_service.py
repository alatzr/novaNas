"""Native NovaNAS AI Agent Engine helpers and NanoAgentRuntime singleton."""

import html as _html
import json
import os
import re
import secrets
import ssl
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import quote, urlencode, urlparse

from ..core.config import (
    AI_CONFIG_PATH,
    AI_HISTORY_PATH,
    CLIPBOARD_TTL,
    CONFIG,
    DATA_DIR,
    NAS_ROOT,
)
from ..core.storage import (
    _format_size_short,
    load_json_file,
    safe_nas_path,
    save_json_file,
    to_rel_path,
)
from ..core.telemetry import (
    get_lan_ip,
    get_services_status,
    read_battery,
    read_cpu_percent,
    read_disk,
    read_memory,
    read_uptime,
)
from .clipboard_service import append_clipboard_note, cleanup_expired_notes
from .comics_service import _build_pica_opener, load_pica_config, scan_local_comics
from .domain import agent_engine as _get_agent_engine

_ai_lock = threading.Lock()

AI_DEFAULT_CONFIG = {
    "base_url": "https://aihub.dog/v1",
    "api_key": "",
    "model": "gpt-6.2-sol",
    "use_proxy": False,
    "enable_tools": True,
    "system_prompt": (
        "你是 NovaNAS 智能管家，运行在用户的华为 nova 2s 个人私有云 NAS 上。"
        "你既可以联网搜索实时资讯和读取网页内容（使用 web_search / fetch_webpage 工具），"
        "也可以调用内置 NAS 工具实时查看 NAS 状态、搜索/读取文件、查看或写入跨端剪贴板、"
        "管理 qBittorrent 磁力下载以及查看本地漫画书架。回答请简洁清晰、使用中文 Markdown 格式。"
    ),
}

AI_TOOLS_SPEC = [
    {
        "type": "function",
        "function": {
            "name": "get_nas_status",
            "description": "获取 NovaNAS 手机实时状态：CPU、内存、存储空间、电池电量与温度、运行时间、局域网IP及各项服务运行状态。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_or_search_files",
            "description": "浏览 NAS 指定目录的文件列表，或按关键词全盘搜索 NAS 中的文件（如电影、文档、照片、漫画等）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "要浏览的目录路径，例如 '/'、'/Movies'、'/Downloads'、'/Photos'"},
                    "query": {"type": "string", "description": "可选：按文件名关键词全盘搜索（不为空时执行搜索）"},
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "read_text_file",
            "description": "读取 NAS 中某个文本/代码/Markdown/JSON 文件的内容（最多前 6000 字符），用于总结或分析。",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "文件在 NAS 中的相对路径，例如 '/notes.txt'"},
                },
                "required": ["path"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_clipboard_notes",
            "description": "读取用户跨端临时剪贴板中最近的内容（文字、图片、临时文件列表）。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "add_clipboard_note",
            "description": "将一段文字、总结或链接写入跨端临时剪贴板，方便用户在手机和电脑上直接复制。",
            "parameters": {
                "type": "object",
                "properties": {
                    "text": {"type": "string", "description": "要写入剪贴板的文字内容"},
                },
                "required": ["text"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "qbittorrent_status",
            "description": "查看 qBittorrent 磁力下载状态、DHT 节点数以及所有下载任务的进度、速度与大小。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "qbittorrent_add_magnet",
            "description": "向 qBittorrent 添加一条磁力链接（magnet:?...）或种子 URL 开始后台下载。",
            "parameters": {
                "type": "object",
                "properties": {
                    "url": {"type": "string", "description": "磁力链接或种子 URL"},
                },
                "required": ["url"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_local_comics",
            "description": "查看 NAS 本地漫画书架（/Comics）中已缓存的所有漫画及其章节数和阅读进度。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "web_search",
            "description": "联网搜索实时信息（新闻、天气、教程、资料、最新动态等），返回网页标题、摘要和链接。",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "要搜索的关键词"},
                    "max_results": {"type": "integer", "description": "返回结果数量，默认 6"},
                },
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "fetch_webpage",
            "description": "联网抓取并提取指定网页（http/https）的正文纯文本内容，用于阅读文章、文档、GitHub 项目或总结链接。",
            "parameters": {
                "type": "object",
                "properties": {
                    "url": {"type": "string", "description": "要读取的网页完整 URL"},
                },
                "required": ["url"],
            },
        },
    },
]


def _normalize_ai_base(url: str) -> str:
    u = (url or "").strip().rstrip("/")
    if not u:
        return "https://aihub.dog/v1"
    if not u.endswith("/v1"):
        u += "/v1"
    return u


def load_ai_config() -> dict:
    cfg = dict(AI_DEFAULT_CONFIG)
    saved = load_json_file(AI_CONFIG_PATH, {})
    if isinstance(saved, dict):
        cfg.update(saved)
    cfg["base_url"] = _normalize_ai_base(cfg.get("base_url", ""))
    return cfg


def save_ai_config(cfg: dict):
    save_json_file(AI_CONFIG_PATH, cfg)
    try:
        os.chmod(AI_CONFIG_PATH, 0o600)
    except OSError:
        pass


def _ai_http_request(method: str, endpoint: str, payload=None, cfg=None, timeout: int = 90):
    cfg = cfg or load_ai_config()
    api_key = (cfg.get("api_key") or "").strip()
    if not api_key:
        raise RuntimeError("尚未配置 API Key，请点击右上角「API 设置」填写")
    url = _normalize_ai_base(cfg.get("base_url", "")) + endpoint
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
        "User-Agent": "NovaNAS-Agent/1.0",
    }
    proxy_url = ""
    if cfg.get("use_proxy"):
        proxy_url = (load_pica_config().get("proxy") or "").strip()
    opener = _build_pica_opener(proxy_url)
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with opener.open(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return json.loads(raw)
    except urllib.error.HTTPError as e:
        err_body = ""
        try:
            err_body = e.read().decode("utf-8", errors="replace")[:400]
        except Exception:
            pass
        raise RuntimeError(f"API HTTP {e.code}: {err_body or e.reason}")


def ai_list_models(cfg=None) -> list:
    data = _ai_http_request("GET", "/models", None, cfg=cfg, timeout=15)
    items = data.get("data") or []
    return sorted([str(m.get("id")) for m in items if isinstance(m, dict) and m.get("id")])


def _execute_ai_tool(name: str, args: dict) -> str:
    try:
        if name == "get_nas_status":
            info = {
                "ip": get_lan_ip(),
                "wan_url": CONFIG.get("wan_url", ""),
                "cpu_percent": read_cpu_percent(),
                "memory": read_memory(),
                "disk": read_disk(),
                "battery": read_battery(),
                "uptime_sec": read_uptime(),
                "services": get_services_status(),
            }
            return json.dumps(info, ensure_ascii=False)

        if name == "list_or_search_files":
            query = str(args.get("query") or "").strip().lower()
            rel_path = str(args.get("path") or "/").strip() or "/"
            if query:
                matches = []
                for root, dirs, files in os.walk(NAS_ROOT):
                    dirs[:] = [d for d in dirs if not d.startswith(".")]
                    for fn in files:
                        if fn.startswith("."):
                            continue
                        if query in fn.lower():
                            fp = os.path.join(root, fn)
                            try:
                                sz = os.path.getsize(fp)
                            except OSError:
                                sz = 0
                            matches.append({"path": to_rel_path(fp), "size": _format_size_short(sz)})
                            if len(matches) >= 40:
                                break
                    if len(matches) >= 40:
                        break
                return json.dumps({"query": query, "count": len(matches), "matches": matches}, ensure_ascii=False)
            full = safe_nas_path(rel_path)
            if not os.path.isdir(full):
                return json.dumps({"error": f"目录不存在：{rel_path}"}, ensure_ascii=False)
            entries = []
            for ent in sorted(os.scandir(full), key=lambda e: (not e.is_dir(), e.name.lower()))[:60]:
                if ent.name.startswith("."):
                    continue
                entries.append({
                    "name": ent.name,
                    "type": "dir" if ent.is_dir() else "file",
                    "size": _format_size_short(ent.stat().st_size) if ent.is_file() else "",
                })
            return json.dumps({"path": rel_path, "entries": entries}, ensure_ascii=False)

        if name == "read_text_file":
            rel_path = str(args.get("path") or "").strip()
            full = safe_nas_path(rel_path)
            if not os.path.isfile(full):
                return json.dumps({"error": f"文件不存在：{rel_path}"}, ensure_ascii=False)
            with open(full, "r", encoding="utf-8", errors="replace") as f:
                content = f.read(6000)
            return json.dumps({"path": rel_path, "content": content}, ensure_ascii=False)

        if name == "get_clipboard_notes":
            notes = cleanup_expired_notes()[:15]
            summary = []
            for n in notes:
                summary.append({
                    "type": n.get("type", "text"),
                    "text": (n.get("text") or "")[:500] if n.get("type", "text") == "text" else "",
                    "filename": n.get("filename", ""),
                    "size": _format_size_short(n.get("size", 0)) if n.get("size") else "",
                })
            return json.dumps({"count": len(summary), "items": summary}, ensure_ascii=False)

        if name == "add_clipboard_note":
            text = str(args.get("text") or "").strip()
            if not text:
                return json.dumps({"error": "内容不能为空"}, ensure_ascii=False)
            now = int(time.time())
            append_clipboard_note({
                "id": "n_" + secrets.token_hex(12),
                "type": "text",
                "text": text[:10000],
                "created": now,
                "expires_at": now + CLIPBOARD_TTL,
            })
            return json.dumps({"ok": True, "message": "已写入跨端临时剪贴板（24小时自动释放）"}, ensure_ascii=False)

        if name == "qbittorrent_status":
            with urllib.request.urlopen("http://127.0.0.1:8080/api/v2/transfer/info", timeout=5) as r:
                tinfo = json.loads(r.read().decode("utf-8", "ignore"))
            with urllib.request.urlopen("http://127.0.0.1:8080/api/v2/torrents/info", timeout=5) as r:
                torrents = json.loads(r.read().decode("utf-8", "ignore"))
            items = [{
                "name": t.get("name"),
                "state": t.get("state"),
                "progress_pct": round(float(t.get("progress") or 0) * 100, 1),
                "size": _format_size_short(int(t.get("size") or 0)),
                "dl_speed": _format_size_short(int(t.get("dlspeed") or 0)) + "/s",
            } for t in torrents[:20]]
            return json.dumps({
                "connection_status": tinfo.get("connection_status"),
                "dht_nodes": tinfo.get("dht_nodes"),
                "dl_speed": _format_size_short(int(tinfo.get("dl_info_speed") or 0)) + "/s",
                "torrents": items,
            }, ensure_ascii=False)

        if name == "qbittorrent_add_magnet":
            url = str(args.get("url") or "").strip()
            if not url:
                return json.dumps({"error": "磁力链接为空"}, ensure_ascii=False)
            req = urllib.request.Request(
                "http://127.0.0.1:8080/api/v2/torrents/add",
                data=urlencode({"urls": url}).encode("utf-8"),
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=8) as r:
                resp_txt = r.read().decode("utf-8", "ignore")
            return json.dumps({"ok": True, "response": resp_txt[:200]}, ensure_ascii=False)

        if name == "list_local_comics":
            books = scan_local_comics()
            res = [{
                "title": b.get("title"),
                "chapters": b.get("chapters_count", 1),
                "progress": b.get("progress"),
            } for b in books[:40]]
            return json.dumps({"count": len(res), "books": res}, ensure_ascii=False)

        if name == "web_search":
            query = str(args.get("query") or "").strip()
            limit = max(1, min(10, int(args.get("max_results") or 6)))
            if not query:
                return json.dumps({"error": "搜索关键词不能为空"}, ensure_ascii=False)
            url = f"https://cn.bing.com/search?q={quote(query)}"
            req = urllib.request.Request(url, headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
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
                link = _html.unescape(m.group(1))
                title = _html.unescape(re.sub(r"<[^>]+>", "", m.group(2))).strip()
                snip = _html.unescape(re.sub(r"<[^>]+>", "", p.group(1))).strip() if p else ""
                results.append({"title": title, "snippet": snip[:260], "url": link})
                if len(results) >= limit:
                    break
            return json.dumps({"query": query, "count": len(results), "results": results}, ensure_ascii=False)

        if name == "fetch_webpage":
            target_url = str(args.get("url") or "").strip()
            parsed = urlparse(target_url)
            if parsed.scheme not in ("http", "https"):
                return json.dumps({"error": "仅支持 http/https 链接"}, ensure_ascii=False)
            proxy_url = (load_pica_config().get("proxy") or "").strip()
            opener = _build_pica_opener("")
            req = urllib.request.Request(target_url, headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
                "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
            })
            try:
                raw = opener.open(req, timeout=12).read(250000).decode("utf-8", "ignore")
            except Exception:
                if proxy_url:
                    raw = _build_pica_opener(proxy_url).open(req, timeout=12).read(250000).decode("utf-8", "ignore")
                else:
                    raise
            raw = re.sub(r"<(script|style|noscript|svg|header|footer|nav)[^>]*>.*?</\1>", " ", raw, flags=re.S | re.I)
            text = _html.unescape(re.sub(r"<[^>]+>", " ", raw))
            text = re.sub(r"\s+", " ", text).strip()
            return json.dumps({"url": target_url, "content": text[:5000]}, ensure_ascii=False)

        return json.dumps({"error": f"未知工具：{name}"}, ensure_ascii=False)
    except Exception as e:
        return json.dumps({"error": str(e)}, ensure_ascii=False)


def run_ai_agent_chat(session_id: str, user_msg: str, model_override: str = "") -> dict:
    cfg = load_ai_config()
    model = (model_override or cfg.get("model") or "gpt-6.2-sol").strip()
    enable_tools = bool(cfg.get("enable_tools", True))

    with _ai_lock:
        sessions = load_json_file(AI_HISTORY_PATH, [])
        sess = next((s for s in sessions if s.get("id") == session_id), None)
        if not sess:
            sess = {
                "id": session_id or f"s_{int(time.time() * 1000)}",
                "title": user_msg[:24] or "新对话",
                "created": int(time.time()),
                "updated": int(time.time()),
                "messages": [],
            }
            sessions.insert(0, sess)
        history_msgs = list(sess.get("messages") or [])

    api_msgs = []
    sys_prompt = (cfg.get("system_prompt") or AI_DEFAULT_CONFIG["system_prompt"]).strip()
    if sys_prompt:
        api_msgs.append({"role": "system", "content": sys_prompt})
    for m in history_msgs[-16:]:
        if m.get("role") in ("user", "assistant") and m.get("content"):
            api_msgs.append({"role": m["role"], "content": m["content"]})
    api_msgs.append({"role": "user", "content": user_msg})

    tool_trace = []
    final_reply = ""
    for _round in range(5):
        payload = {"model": model, "messages": api_msgs}
        if enable_tools:
            payload["tools"] = AI_TOOLS_SPEC
            payload["tool_choice"] = "auto"
        resp = _ai_http_request("POST", "/chat/completions", payload, cfg=cfg, timeout=90)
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
                result_str = _execute_ai_tool(fname, parsed_args)
                tool_trace.append({"name": fname, "args": parsed_args, "result": result_str[:300]})
                api_msgs.append({
                    "role": "tool",
                    "tool_call_id": tc.get("id") or f"call_{_round}",
                    "name": fname,
                    "content": result_str,
                })
            continue
        final_reply = str(msg.get("content") or "").strip()
        break

    if not final_reply:
        final_reply = "（模型未返回文本内容）"

    now = int(time.time())
    with _ai_lock:
        sessions = load_json_file(AI_HISTORY_PATH, [])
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
        save_json_file(AI_HISTORY_PATH, sessions[:20])

    return {"session": sess, "reply": final_reply, "tools": tool_trace, "model": model}


_NANO_AGENT_INSTANCE = None


def get_nano_agent():
    global _NANO_AGENT_INSTANCE
    if _NANO_AGENT_INSTANCE is None:
        agent_engine = _get_agent_engine()

        def _get_nas_status():
            return {
                "ip": get_lan_ip(),
                "wan_url": CONFIG.get("wan_url", ""),
                "cpu_percent": read_cpu_percent(),
                "memory": read_memory(),
                "disk": read_disk(),
                "battery": read_battery(),
                "uptime_sec": read_uptime(),
                "services": get_services_status(),
            }

        def _list_or_search_files(args):
            return _execute_ai_tool("list_or_search_files", args)

        def _read_text_file(args):
            return _execute_ai_tool("read_text_file", args)

        def _get_clipboard():
            return _execute_ai_tool("get_clipboard_notes", {})

        def _add_clipboard(txt):
            return _execute_ai_tool("add_clipboard_note", {"text": txt})

        def _qb_status():
            return _execute_ai_tool("qbittorrent_status", {})

        def _qb_add(url):
            return _execute_ai_tool("qbittorrent_add_magnet", {"url": url})

        def _local_comics():
            return _execute_ai_tool("list_local_comics", {})

        _NANO_AGENT_INSTANCE = agent_engine.NanoAgentRuntime(
            DATA_DIR,
            NAS_ROOT,
            {
                "get_nas_status": _get_nas_status,
                "list_or_search_files": _list_or_search_files,
                "read_text_file": _read_text_file,
                "safe_nas_path": safe_nas_path,
                "get_clipboard_notes": _get_clipboard,
                "add_clipboard_note": _add_clipboard,
                "qbittorrent_status": _qb_status,
                "qbittorrent_add_magnet": _qb_add,
                "list_local_comics": _local_comics,
                "get_proxy": lambda: (load_pica_config().get("proxy") or "").strip(),
                "build_opener": _build_pica_opener,
            },
        )
    return _NANO_AGENT_INSTANCE
