"""Domain routes for Fitness Manager (/api/fitness/*)."""

from ..core.config import DATA_DIR
from ..core.http import RequestContext
from ..core.router import Router
from ..services import ai_service, domain

router = Router()


@router.get("/api/fitness/dashboard")
def fitness_dashboard(ctx: RequestContext):
    d = ctx.q("date", "")
    res = domain.fitness_manager().get_dashboard(DATA_DIR, d)
    crons = ai_service.get_nano_agent().list_crons()
    res["reminders"] = {
        "daily_check": any(c.get("name") == "健身饮食晚间提醒" and c.get("enabled") for c in crons),
        "weekly_review": any(c.get("name") == "健身与饮食每周复盘" and c.get("enabled") for c in crons),
    }
    ctx.send_json(res)


@router.get("/api/fitness/export")
def fitness_export(ctx: RequestContext):
    fm = domain.fitness_manager()
    csv_txt = fm.export_csv(DATA_DIR).encode("utf-8")
    fname = f"novanas_fitness_{fm.today_str()}.csv"
    ctx.send_bytes(
        csv_txt,
        "text/csv; charset=utf-8",
        200,
        extra_headers=[("Content-Disposition", f'attachment; filename="{fname}"')],
    )


@router.post("/api/fitness/profile")
def fitness_profile(ctx: RequestContext):
    try:
        dash = domain.fitness_manager().update_profile(DATA_DIR, ctx.read_json())
        ctx.send_json({"ok": True, "dashboard": dash})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/fitness/meal")
def fitness_meal(ctx: RequestContext):
    fm = domain.fitness_manager()
    body = ctx.read_json()
    act = str(body.get("action") or "add")
    d = str(body.get("date") or "")
    try:
        if act == "delete":
            ctx.send_json(fm.delete_meal(DATA_DIR, d, str(body.get("id") or "")))
        elif act == "update":
            ctx.send_json(fm.update_meal(DATA_DIR, d, str(body.get("id") or ""), body))
        elif act == "copy_yesterday":
            ctx.send_json(fm.copy_yesterday_meal(DATA_DIR, d, str(body.get("meal_type") or "")))
        elif act == "save_food":
            ctx.send_json(fm.save_custom_food(DATA_DIR, body.get("food") or body))
        elif act == "delete_food":
            ctx.send_json(fm.delete_custom_food(DATA_DIR, str(body.get("id") or "")))
        else:
            items = body.get("items") if isinstance(body.get("items"), list) else [body]
            ctx.send_json(fm.add_meals(DATA_DIR, d, items, source=str(body.get("source") or "manual")))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/fitness/fasting")
def fitness_fasting(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(domain.fitness_manager().update_fasting(
            DATA_DIR,
            action=str(body.get("action") or "start"),
            plan_hours=int(body.get("plan_hours") or 16),
            date_str=str(body.get("date") or ""),
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/fitness/schedule")
def fitness_schedule(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(domain.fitness_manager().update_week_schedule(
            DATA_DIR,
            body.get("schedule") if isinstance(body.get("schedule"), dict) else {},
            date_str=str(body.get("date") or ""),
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/fitness/ai-plan")
def fitness_ai_plan(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(domain.fitness_manager().ai_generate_home_plan(
            ai_service.get_nano_agent(),
            DATA_DIR,
            equipment=str(body.get("equipment") or "徒手+瑜伽垫"),
            minutes=int(body.get("minutes") or 25),
            focus=str(body.get("focus") or "全身减脂塑形"),
            note=str(body.get("note") or ""),
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/fitness/workout")
def fitness_workout(ctx: RequestContext):
    fm = domain.fitness_manager()
    body = ctx.read_json()
    act = str(body.get("action") or "save")
    d = str(body.get("date") or "")
    try:
        if act == "delete":
            ctx.send_json(fm.delete_workout(DATA_DIR, d, str(body.get("id") or "")))
        elif act == "save_template":
            ctx.send_json(fm.save_workout_template(DATA_DIR, body.get("plan") or body))
        elif act == "delete_template":
            ctx.send_json(fm.delete_workout_template(DATA_DIR, str(body.get("id") or "")))
        else:
            wk = body.get("workout") if isinstance(body.get("workout"), dict) else body
            ctx.send_json(fm.save_workout(DATA_DIR, d, wk, source=str(body.get("source") or "manual")))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/fitness/body")
def fitness_body(ctx: RequestContext):
    fm = domain.fitness_manager()
    body = ctx.read_json()
    act = str(body.get("action") or "body")
    d = str(body.get("date") or "")
    try:
        if act == "water":
            ctx.send_json(fm.update_water(DATA_DIR, d, delta_ml=int(body.get("delta_ml") or 0), set_ml=body.get("set_ml")))
        else:
            ctx.send_json(fm.log_body_metric(DATA_DIR, d, body))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/fitness/ai-parse")
def fitness_ai_parse(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(domain.fitness_manager().ai_parse_entry(
            ai_service.get_nano_agent(),
            DATA_DIR,
            text=str(body.get("text") or ""),
            image_data_url=str(body.get("image") or ""),
            hint=str(body.get("hint") or "auto"),
            date_str=str(body.get("date") or ""),
            auto_save=bool(body.get("auto_save", False)),
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/fitness/ai-suggest")
def fitness_ai_suggest(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(domain.fitness_manager().ai_suggest_next_meal(
            ai_service.get_nano_agent(), DATA_DIR, date_str=str(body.get("date") or "")
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/fitness/ai-review")
def fitness_ai_review(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(domain.fitness_manager().ai_weekly_review(
            ai_service.get_nano_agent(), DATA_DIR, days=int(body.get("days") or 7)
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/fitness/reminders")
def fitness_reminders(ctx: RequestContext):
    body = ctx.read_json()
    kind = str(body.get("kind") or "")
    enabled = bool(body.get("enabled", True))
    ag = ai_service.get_nano_agent()
    meta = {
        "daily_check": ("健身饮食晚间提醒", "21:00", "调用 fitness_summary 检查我今天的饮食热量、蛋白质缺口、喝水量和居家训练打卡情况，用 3 句话温柔提醒我今晚还需要补什么，并通过 notify_user 通知我。"),
        "weekly_review": ("健身与饮食每周复盘", "20:30", "请先确认今天是否为周日（用 shell date +%u，7 为周日；非周日则静默回复跳过）。若为周日，调用 fitness_summary(days=7) 生成本周居家健身与饮食复盘（含亮点、小问题和下周3条行动），并推送给我。"),
    }
    if kind not in meta:
        ctx.send_json({"error": "未知提醒类型"}, 400)
        return
    name, dtime, prompt = meta[kind]
    crons = ag.list_crons()
    existing = next((c for c in crons if c.get("name") == name), None)
    if existing:
        ag.toggle_cron(existing["id"], enabled)
    elif enabled:
        ag.add_cron(name=name, prompt=prompt, daily_time=dtime, enabled=True)
    crons = ag.list_crons()
    ctx.send_json({
        "ok": True,
        "reminders": {
            "daily_check": any(c.get("name") == "健身饮食晚间提醒" and c.get("enabled") for c in crons),
            "weekly_review": any(c.get("name") == "健身与饮食每周复盘" and c.get("enabled") for c in crons),
        },
    })


def register_routes(target_router: Router) -> Router:
    """Register Fitness Manager routes on target_router."""
    target_router.include_router(router)
    return target_router
