"""Global search (Command Palette) & SQLite WAL/FTS5 status routes."""

from ..core import db
from ..core.auth import is_bills_unlocked_headers
from ..core.http import RequestContext
from ..core.router import Router


def api_search(ctx: RequestContext):
    q = ctx.q("q", "")
    scope = ctx.q("scope", "all") or "all"
    try:
        limit = max(1, min(100, int(ctx.q("limit", "30") or 30)))
    except (TypeError, ValueError):
        limit = 30
    try:
        bills_unlocked = is_bills_unlocked_headers(ctx.handler.headers)
        res = db.search_all(q, scope=scope, limit=limit)
        if not bills_unlocked and isinstance(res, dict):
            if isinstance(res.get("results"), list):
                res["results"] = [r for r in res["results"] if r.get("scope") != "bills"]
                res["total"] = len(res["results"])
            if isinstance(res.get("counts"), dict) and "bills" in res["counts"]:
                res["counts"]["bills"] = 0
            if scope == "bills":
                res["bills_locked"] = True
        ctx.send_json(res)
    except Exception as e:
        ctx.send_json({"ok": False, "error": f"搜索失败: {e}"}, 500)


def api_search_reindex(ctx: RequestContext):
    try:
        indexed = db.sync_search_index(force=True)
        status = db.get_db_status()
        status["reindexed"] = indexed
        ctx.send_json(status)
    except Exception as e:
        ctx.send_json({"ok": False, "error": f"重建索引失败: {e}"}, 500)


def api_db_status(ctx: RequestContext):
    try:
        ctx.send_json(db.get_db_status())
    except Exception as e:
        ctx.send_json({"ok": False, "error": f"数据库状态读取失败: {e}"}, 500)


def register_routes(target_router: Router) -> Router:
    """Register global search & SQLite status routes on the given Router."""
    target_router.add_route("GET", "/api/search", api_search, auth="session", name="api_search")
    target_router.add_route(
        "POST", "/api/search/reindex", api_search_reindex, auth="session", name="api_search_reindex"
    )
    target_router.add_route(
        "GET", "/api/db/status", api_db_status, auth="session", name="api_db_status"
    )
    return target_router


router = register_routes(Router())
