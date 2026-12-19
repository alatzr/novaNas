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


@router.get("/api/ai/projects")
def ai_projects_get(ctx: RequestContext):
    ctx.send_json({"ok": True, "projects": ai_service.get_nano_agent().list_projects()})


@router.get("/api/ai/projects/browse")
def ai_projects_browse(ctx: RequestContext):
    path = ctx.q("path", "")
    try:
        ctx.send_json(ai_service.get_nano_agent().browse_directories(path))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/ai/projects")
def ai_projects_mutate(ctx: RequestContext):
    body = ctx.read_json()
    action = str(body.get("action") or "create").strip().lower()
    agent = ai_service.get_nano_agent()
    try:
        if action == "create":
            res = agent.create_project(
                name=str(body.get("name") or ""),
                path=str(body.get("path") or ""),
                icon=str(body.get("icon") or "📁"),
                permission_mode=str(body.get("permission_mode") or ""),
                instructions=str(body.get("instructions") or ""),
                mkdir=bool(body.get("mkdir", True)),
            )
            ctx.send_json(res)
        elif action == "update":
            res = agent.update_project(str(body.get("id") or ""), body)
            ctx.send_json(res)
        elif action == "delete":
            res = agent.delete_project(str(body.get("id") or ""))
            ctx.send_json(res)
        else:
            ctx.send_json({"error": "未知项目操作"}, 400)
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.get("/api/ai/sessions")
def ai_sessions_get(ctx: RequestContext):
    sessions = [s for s in load_json_file(AI_HISTORY_PATH, []) if s.get("id") != "bills_quick_session"]
    projects = ai_service.get_nano_agent().list_projects()
    ctx.send_json({"sessions": sessions, "projects": projects})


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
        created_sess = None
        if action == "create":
            now = int(time.time())
            pid = str(body.get("project_id") or "").strip() or ai_service.get_nano_agent().list_projects()[0]["id"]
            title = str(body.get("title") or "新对话").strip()[:40] or "新对话"
            created_sess = {
                "id": f"s_{int(time.time() * 1000)}",
                "title": title,
                "project_id": pid,
                "created": now,
                "updated": now,
                "messages": [],
            }
            sessions.insert(0, created_sess)
        elif action == "move":
            sid = str(body.get("id") or "")
            pid = str(body.get("project_id") or "").strip()
            if pid:
                for s in sessions:
                    if s.get("id") == sid:
                        s["project_id"] = pid
                        break
        elif action == "delete":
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
    resp = {"ok": True, "sessions": visible_sessions}
    if created_sess is not None:
        resp["session"] = created_sess
    ctx.send_json(resp)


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
    h.close_connection = True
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


@router.post("/api/ai/run/approve")
def ai_run_approve(ctx: RequestContext):
    body = ctx.read_json()
    run_id = str(body.get("run_id") or "").strip()
    approval_id = str(body.get("approval_id") or "").strip()
    decision = str(body.get("decision") or "deny").strip().lower()
    if decision not in ("allow", "allow_session", "deny"):
        decision = "deny"
    ok = ai_service.get_nano_agent().resolve_run_approval(run_id, approval_id, decision)
    ctx.send_json({"ok": ok, "decision": decision})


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
    effort = str(body.get("reasoning_effort") or "").strip().lower()
    project_id = str(body.get("project_id") or "").strip()
    perm_mode = str(body.get("permission_mode") or "").strip().lower()
    forced_skills = body.get("skills") if isinstance(body.get("skills"), list) else None
    if not msg:
        ctx.send_json({"error": "消息不能为空"}, 400)
        return
    h.close_connection = True
    h.send_response(200)
    h.send_header("Content-Type", "text/event-stream; charset=utf-8")
    h.send_header("Cache-Control", "no-cache, no-store")
    h.send_header("X-Accel-Buffering", "no")
    h.send_header("Connection", "close")
    h.end_headers()
    try:
        for ev in ai_service.get_nano_agent().chat_stream(
            sid,
            msg,
            model_override=model,
            mode=mode,
            forced_skills=forced_skills,
            reasoning_effort=effort,
            project_id=project_id,
            permission_mode=perm_mode,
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
    effort = str(body.get("reasoning_effort") or "").strip().lower()
    project_id = str(body.get("project_id") or "").strip()
    perm_mode = str(body.get("permission_mode") or "").strip().lower()
    forced_skills = body.get("skills") if isinstance(body.get("skills"), list) else None
    if not msg:
        ctx.send_json({"error": "消息不能为空"}, 400)
        return
    try:
        res = ai_service.get_nano_agent().chat(
            sid,
            msg,
            model_override=model,
            mode=mode,
            forced_skills=forced_skills,
            reasoning_effort=effort,
            project_id=project_id,
            permission_mode=perm_mode,
        )
        ctx.send_json({"ok": True, **res})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/ai/reader/stream")
def ai_reader_stream(ctx: RequestContext):
    """Lightweight streaming LLM companion for the Books reader floating window.

    Uses the user's configured AI provider/model from ai_config.json directly,
    without tool-calling overhead or polluting the main AI Assistant session list.
    """
    h = ctx.handler
    body = ctx.read_json()
    action = str(body.get("action") or "explain").strip().lower()
    selected = str(body.get("selected_text") or "").strip()[:1500]
    context = str(body.get("context") or "").strip()[:2000]
    book_title = str(body.get("book_title") or "").strip()[:160]
    author = str(body.get("author") or "").strip()[:100]
    chapter_title = str(body.get("chapter_title") or "").strip()[:160]
    question = str(body.get("question") or "").strip()[:1000]
    history = body.get("history") if isinstance(body.get("history"), list) else []

    if not selected and not question:
        ctx.send_json({"error": "请先选中一段文字或输入问题"}, 400)
        return

    agent = ai_service.get_nano_agent()
    cfg = agent.load_config()
    model = str(body.get("model") or cfg.get("model") or "").strip()
    if not model:
        ctx.send_json({"error": "尚未配置默认模型，请先在 AI 助手设置中选择模型"}, 400)
        return

    meta_parts = []
    if book_title:
        meta_parts.append(f"书名：《{book_title}》")
    if author:
        meta_parts.append(f"作者：{author}")
    if chapter_title:
        meta_parts.append(f"当前章节：{chapter_title}")
    meta_line = "，".join(meta_parts)

    sys_prompt = (
        "你是嵌入在私人书房阅读器中的「伴读 AI 助手」。"
        "请用简洁、凝练、有洞察力的中文回复，适合在手机浮窗中快速阅读。"
        "避免冗长套话，直接切中要点，善用短段落或要点列表。"
    )
    if meta_line:
        sys_prompt += f"\n当前阅读背景：{meta_line}。"

    messages = [{"role": "system", "content": sys_prompt}]
    for item in history[-8:]:
        if not isinstance(item, dict):
            continue
        r = str(item.get("role") or "")
        c = str(item.get("content") or "").strip()
        if r in ("user", "assistant") and c:
            messages.append({"role": r, "content": c[:2500]})

    if not history:
        ctx_block = f"\n\n【所在上下文】\n{context}" if context and context != selected else ""
        if action == "translate":
            user_prompt = (
                f"请翻译以下选中内容（若是外文请译为自然流畅的中文；若是文言/古汉语请译为现代白话；若是现代中文请提供地道英文翻译并简注关键表达）：\n"
                f"「{selected}」{ctx_block}"
            )
        elif action == "deep":
            user_prompt = (
                f"请结合本书语境，深入赏析以下选中内容（包括作者意图、文学/思想背景或深层隐喻）：\n"
                f"「{selected}」{ctx_block}"
            )
        elif action == "ask" and question:
            user_prompt = f"针对以下选中内容：\n「{selected}」{ctx_block}\n\n我的问题：{question}"
        else:
            user_prompt = (
                f"请结合上下文，简明清晰地解释以下选中词句的含义与表达效果：\n"
                f"「{selected}」{ctx_block}"
            )
        messages.append({"role": "user", "content": user_prompt})
    elif question:
        messages.append({"role": "user", "content": question})

    h.close_connection = True
    h.send_response(200)
    h.send_header("Content-Type", "text/event-stream; charset=utf-8")
    h.send_header("Cache-Control", "no-cache, no-store")
    h.send_header("X-Accel-Buffering", "no")
    h.send_header("Connection", "close")
    h.end_headers()

    payload = {
        "model": model,
        "messages": messages,
        "temperature": 0.4 if action == "translate" else 0.65,
    }
    try:
        for ev_type, ev_val in agent._stream_completion(payload, cfg, timeout=60):
            if ev_type == "delta" and ev_val:
                chunk = f"data: {json.dumps({'type': 'delta', 'text': ev_val}, ensure_ascii=False)}\n\n".encode("utf-8")
                h.wfile.write(chunk)
                h.wfile.flush()
            elif ev_type == "end":
                chunk = f"data: {json.dumps({'type': 'done'}, ensure_ascii=False)}\n\n".encode("utf-8")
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
