"""Built-in AI Assistant (NanoAgent) routes (/api/ai/*)."""

import json
import time

from ..core.config import AI_HISTORY_PATH
from ..core.http import RequestContext
from ..core.router import Router
from ..core.storage import load_json_file, save_json_file
from ..services import ai_service

router = Router()


@router.get("/api/ai/config")
def ai_config_get(ctx: RequestContext):
    ctx.send_json(ai_service.get_nano_agent().get_public_config())


@router.post("/api/ai/config")
def ai_config_save(ctx: RequestContext):
    body = ctx.read_json()
    pub = ai_service.get_nano_agent().save_config(body)
    ctx.send_json({"ok": True, "config": pub})


@router.get("/api/ai/models")
def ai_models_get(ctx: RequestContext):
    try:
        ctx.send_json({"models": ai_service.get_nano_agent().list_models()})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/ai/models")
def ai_models_post(ctx: RequestContext):
    body = ctx.read_json()
    t0 = time.time()
    try:
        models = ai_service.get_nano_agent().list_models(override=body if isinstance(body, dict) else None)
        ctx.send_json({"ok": True, "models": models, "latency_ms": int((time.time() - t0) * 1000)})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/ai/test")
def ai_test(ctx: RequestContext):
    body = ctx.read_json()
    t0 = time.time()
    try:
        res = ai_service.get_nano_agent().test_connection(override=body if isinstance(body, dict) else None)
        ctx.send_json(res)
    except Exception as e:
        ctx.send_json({"ok": False, "error": str(e), "latency_ms": int((time.time() - t0) * 1000)})


@router.get("/api/ai/sessions")
def ai_sessions_get(ctx: RequestContext):
    sessions = [s for s in load_json_file(AI_HISTORY_PATH, []) if s.get("id") != "bills_quick_session"]
    ctx.send_json({"sessions": sessions})


@router.post("/api/ai/sessions")
def ai_sessions_mutate(ctx: RequestContext):
    body = ctx.read_json()
    action = str(body.get("action") or "")
    if action == "fork":
        try:
            res = ai_service.get_nano_agent().fork_session(
                str(body.get("id") or ""),
                int(body.get("msg_index") or 0),
                str(body.get("title") or ""),
            )
            ctx.send_json(res)
        except Exception as e:
            ctx.send_json({"error": str(e)}, 400)
        return
    if action == "rewind":
        try:
            res = ai_service.get_nano_agent().rewind_session(
                str(body.get("id") or ""),
                int(body.get("msg_index") or 0),
            )
            ctx.send_json(res)
        except Exception as e:
            ctx.send_json({"error": str(e)}, 400)
        return
    with ai_service._ai_lock:
        sessions = load_json_file(AI_HISTORY_PATH, [])
        if action == "delete":
            sid = str(body.get("id") or "")
            sessions = [s for s in sessions if s.get("id") != sid]
        elif action == "rename":
            sid = str(body.get("id") or "")
            new_title = str(body.get("title") or "").strip()[:40]
            if new_title:
                for s in sessions:
                    if s.get("id") == sid:
                        s["title"] = new_title
                        break
        elif action == "clear":
            sessions = []
        save_json_file(AI_HISTORY_PATH, sessions)
    visible_sessions = [s for s in sessions if s.get("id") != "bills_quick_session"]
    ctx.send_json({"ok": True, "sessions": visible_sessions})


@router.get("/api/ai/memory")
def ai_memory_get(ctx: RequestContext):
    ctx.send_json(ai_service.get_nano_agent().read_memory())


@router.post("/api/ai/memory")
def ai_memory_save(ctx: RequestContext):
    body = ctx.read_json()
    ai_service.get_nano_agent().write_memory(str(body.get("memory") or ""))
    ctx.send_json({"ok": True, **ai_service.get_nano_agent().read_memory()})


@router.get("/api/ai/skills")
def ai_skills_get(ctx: RequestContext):
    ctx.send_json({"skills": ai_service.get_nano_agent().list_skills()})


@router.post("/api/ai/skills")
def ai_skills_mutate(ctx: RequestContext):
    body = ctx.read_json()
    act = str(body.get("action") or "save")
    ag = ai_service.get_nano_agent()
    if act == "toggle":
        skills = ag.toggle_skill(str(body.get("id") or ""), bool(body.get("enabled", True)))
    elif act == "delete":
        skills = ag.delete_skill(str(body.get("id") or ""))
    else:
        skills = ag.save_skill(
            str(body.get("id") or ""),
            str(body.get("name") or ""),
            str(body.get("content") or ""),
            bool(body.get("enabled", True)),
            str(body.get("description") or ""),
        )
    ctx.send_json({"ok": True, "skills": skills})


@router.get("/api/ai/cron")
def ai_cron_get(ctx: RequestContext):
    ctx.send_json({"crons": ai_service.get_nano_agent().list_crons()})


@router.post("/api/ai/cron")
def ai_cron_mutate(ctx: RequestContext):
    body = ctx.read_json()
    act = str(body.get("action") or "add")
    ag = ai_service.get_nano_agent()
    if act == "toggle":
        crons = ag.toggle_cron(str(body.get("id") or ""), bool(body.get("enabled", True)))
        ctx.send_json({"ok": True, "crons": crons})
    elif act == "delete":
        crons = ag.delete_cron(str(body.get("id") or ""))
        ctx.send_json({"ok": True, "crons": crons})
    elif act == "run":
        try:
            ctx.send_json(ag.run_cron_now(str(body.get("id") or "")))
        except Exception as e:
            ctx.send_json({"error": str(e)}, 502)
    elif act == "update":
        crons = ag.update_cron(
            str(body.get("id") or ""),
            str(body.get("name") or ""),
            str(body.get("prompt") or ""),
            int(body.get("interval_minutes") or 0),
            str(body.get("daily_time") or ""),
            bool(body.get("enabled", True)),
        )
        ctx.send_json({"ok": True, "crons": crons})
    else:
        crons = ag.add_cron(
            str(body.get("name") or ""),
            str(body.get("prompt") or ""),
            int(body.get("interval_minutes") or 0),
            str(body.get("daily_time") or ""),
            bool(body.get("enabled", True)),
        )
        ctx.send_json({"ok": True, "crons": crons})


@router.get("/api/ai/mcp")
def ai_mcp_get(ctx: RequestContext):
    ctx.send_json({"servers": ai_service.get_nano_agent().list_mcp_servers()})


@router.post("/api/ai/mcp")
def ai_mcp_mutate(ctx: RequestContext):
    body = ctx.read_json()
    act = str(body.get("action") or "save")
    ag = ai_service.get_nano_agent()
    try:
        if act == "toggle":
            srvs = ag.toggle_mcp_server(str(body.get("id") or ""), bool(body.get("enabled", True)))
            ctx.send_json({"ok": True, "servers": srvs})
        elif act == "delete":
            srvs = ag.delete_mcp_server(str(body.get("id") or ""))
            ctx.send_json({"ok": True, "servers": srvs})
        elif act == "discover":
            ctx.send_json(ag.discover_mcp_server(str(body.get("id") or "")))
        else:
            hdrs = body.get("headers") if isinstance(body.get("headers"), dict) else None
            args_raw = body.get("args")
            if isinstance(args_raw, str):
                args_list = [x for x in args_raw.split() if x]
            elif isinstance(args_raw, list):
                args_list = args_raw
            else:
                args_list = []
            srvs = ag.save_mcp_server(
                str(body.get("id") or ""),
                str(body.get("name") or ""),
                str(body.get("transport") or "http"),
                str(body.get("url") or ""),
                headers=hdrs,
                command=str(body.get("command") or ""),
                args=args_list,
                enabled=bool(body.get("enabled", True)),
            )
            ctx.send_json({"ok": True, "servers": srvs})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/ai/inbox")
def ai_inbox_get(ctx: RequestContext):
    ag = ai_service.get_nano_agent()
    items = ag.list_inbox()
    unread = sum(1 for x in items if not x.get("read"))
    ctx.send_json({"items": items, "unread": unread, "runs": ag.list_recent_runs()})


@router.post("/api/ai/inbox")
def ai_inbox_mutate(ctx: RequestContext):
    body = ctx.read_json()
    act = str(body.get("action") or "read")
    ag = ai_service.get_nano_agent()
    if act == "clear":
        items = ag.clear_inbox()
        ctx.send_json({"ok": True, "items": items, "unread": 0})
    elif act == "test_notify":
        res = ag.push_notification(
            "NovaNAS Agent 测试推送",
            "主动推送通道已连通，后台任务与异常告警将自动通知你。",
            level="success",
            send_external=True,
        )
        ctx.send_json(res)
    else:
        items = ag.mark_inbox_read()
        ctx.send_json({"ok": True, "items": items, "unread": 0})


@router.post("/api/ai/heartbeat")
def ai_heartbeat(ctx: RequestContext):
    body = ctx.read_json()
    res = ai_service.get_nano_agent().run_heartbeat_once(force_notify=bool(body.get("force_notify", False)))
    ctx.send_json(res)


@router.get("/api/ai/artifact")
def ai_artifact(ctx: RequestContext):
    raw_p = ctx.q("path", "")
    mode = ctx.q("mode", "meta")
    ctx.handler._serve_ai_artifact(raw_p, mode)


@router.get("/api/ai/run/status")
def ai_run_status(ctx: RequestContext):
    ag = ai_service.get_nano_agent()
    rid = ctx.q("run_id", "")
    sid = ctx.q("session_id", "")
    run = ag.get_run(rid) if rid else (ag.get_active_run(sid) if sid else None)
    ctx.send_json({"active": run.summary() if run else None})


@router.get("/api/ai/run/stream")
def ai_run_stream(ctx: RequestContext):
    h = ctx.handler
    ag = ai_service.get_nano_agent()
    rid = ctx.q("run_id", "")
    sid = ctx.q("session_id", "")
    from_idx = int(ctx.q("from", "0") or "0")
    run = ag.get_run(rid) if rid else (ag.get_active_run(sid) if sid else None)
    if not run:
        ctx.send_json({"error": "未找到运行中的任务"}, 404)
        return
    h.send_response(200)
    h.send_header("Content-Type", "text/event-stream; charset=utf-8")
    h.send_header("Cache-Control", "no-cache, no-store")
    h.send_header("X-Accel-Buffering", "no")
    h.send_header("Connection", "close")
    h.end_headers()
    try:
        for ev in ag.stream_run(run, from_index=from_idx):
            if ev.get("type") == "ping":
                h.wfile.write(b": ping\n\n")
            else:
                h.wfile.write(f"data: {json.dumps(ev, ensure_ascii=False)}\n\n".encode("utf-8"))
            h.wfile.flush()
    except (BrokenPipeError, ConnectionResetError):
        pass


@router.post("/api/ai/run/stop")
def ai_run_stop(ctx: RequestContext):
    body = ctx.read_json()
    ok = ai_service.get_nano_agent().stop_run(
        session_id=str(body.get("session_id") or ""),
        run_id=str(body.get("run_id") or ""),
    )
    ctx.send_json({"ok": ok})


@router.post("/api/ai/compact")
def ai_compact(ctx: RequestContext):
    body = ctx.read_json()
    sid = str(body.get("session_id") or "").strip()
    try:
        ctx.send_json(ai_service.get_nano_agent().compact_session(sid))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/ai/chat/stream")
def ai_chat_stream(ctx: RequestContext):
    h = ctx.handler
    body = ctx.read_json()
    msg = str(body.get("message") or "").strip()
    sid = str(body.get("session_id") or f"s_{int(time.time() * 1000)}").strip()
    model = str(body.get("model") or "").strip()
    mode = str(body.get("mode") or "").strip()
    forced_skills = body.get("skills") if isinstance(body.get("skills"), list) else None
    if not msg:
        ctx.send_json({"error": "消息不能为空"}, 400)
        return
    h.send_response(200)
    h.send_header("Content-Type", "text/event-stream; charset=utf-8")
    h.send_header("Cache-Control", "no-cache, no-store")
    h.send_header("X-Accel-Buffering", "no")
    h.send_header("Connection", "close")
    h.end_headers()
    try:
        for ev in ai_service.get_nano_agent().chat_stream(
            sid, msg, model_override=model, mode=mode, forced_skills=forced_skills
        ):
            if ev.get("type") == "ping":
                h.wfile.write(b": ping\n\n")
            else:
                chunk = f"data: {json.dumps(ev, ensure_ascii=False)}\n\n".encode("utf-8")
                h.wfile.write(chunk)
            h.wfile.flush()
    except (BrokenPipeError, ConnectionResetError):
        pass
    except Exception as e:
        try:
            err_chunk = f"data: {json.dumps({'type': 'error', 'error': str(e)}, ensure_ascii=False)}\n\n".encode("utf-8")
            h.wfile.write(err_chunk)
            h.wfile.flush()
        except Exception:
            pass


@router.post("/api/ai/chat")
def ai_chat(ctx: RequestContext):
    body = ctx.read_json()
    msg = str(body.get("message") or "").strip()
    sid = str(body.get("session_id") or f"s_{int(time.time() * 1000)}").strip()
    model = str(body.get("model") or "").strip()
    mode = str(body.get("mode") or "").strip()
    forced_skills = body.get("skills") if isinstance(body.get("skills"), list) else None
    if not msg:
        ctx.send_json({"error": "消息不能为空"}, 400)
        return
    try:
        res = ai_service.get_nano_agent().chat(
            sid, msg, model_override=model, mode=mode, forced_skills=forced_skills
        )
        ctx.send_json({"ok": True, **res})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)
