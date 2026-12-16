"""Authentication routes: /api/auth/status, /api/login, /api/logout, /api/change_password."""

import hmac
import os
import time

from ..core.auth import hash_password, make_session_token, verify_password
from ..core.config import CONFIG, PORT, save_config
from ..core.http import RequestContext
from ..core.router import Router
from ..core.telemetry import get_lan_ip

router = Router()


@router.get("/api/auth/verify", auth="session")
def auth_verify(ctx: RequestContext):
    """Lightweight session verification endpoint for edge caches / reverse proxies."""
    ctx.handler.send_response(204)
    ctx.handler.send_header("Cache-Control", "no-store")
    ctx.handler.send_header("Content-Length", "0")
    ctx.handler.end_headers()


@router.get("/api/auth/status", auth="public")
def auth_status(ctx: RequestContext):
    h = ctx.handler
    if not h._is_authenticated():
        ctx.send_json({"authenticated": False})
        return
    via_cf = bool(h.headers.get("CF-Connecting-IP"))
    via_proxy = bool(h.headers.get("X-Real-IP"))
    ctx.send_json(
        {
            "authenticated": True,
            "default_password_changed": CONFIG.get("default_password_changed", False),
            "lan_url": f"http://{get_lan_ip()}:{PORT}",
            "wan_url": CONFIG.get("wan_url", ""),
            "fast_wan_url": CONFIG.get("fast_wan_url", ""),
            "via_wan": bool(via_cf or via_proxy),
            "via_fast_wan": bool(via_proxy and not via_cf),
        }
    )


@router.post("/api/login", auth="public")
def login(ctx: RequestContext):
    try:
        body = ctx.read_json()
    except Exception:
        ctx.send_json({"error": "Invalid JSON"}, 400)
        return
    pw = str(body.get("password", ""))
    if verify_password(pw):
        exp = int(time.time()) + 7 * 86400
        tok = make_session_token(exp)
        cookie = f"novanas_session={tok}; Path=/; HttpOnly; SameSite=Lax; Max-Age={7 * 86400}"
        ctx.send_json({"ok": True}, 200, extra_headers=[("Set-Cookie", cookie)])
    else:
        ctx.send_json({"error": "密码错误"}, 401)


@router.post("/api/logout", auth="public")
def logout(ctx: RequestContext):
    cookie = "novanas_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
    ctx.send_json({"ok": True}, 200, extra_headers=[("Set-Cookie", cookie)])


@router.post("/api/change_password", auth="session")
def change_password(ctx: RequestContext):
    body = ctx.read_json()
    old_pw = str(body.get("old_password", ""))
    new_pw = str(body.get("new_password", "")).strip()
    if len(new_pw) < 4:
        ctx.send_json({"error": "新密码至少需要 4 位"}, 400)
        return
    if not hmac.compare_digest(
        hash_password(old_pw, CONFIG["salt"]), CONFIG["password_hash"]
    ):
        ctx.send_json({"error": "当前密码不正确"}, 400)
        return
    salt = os.urandom(16).hex()
    CONFIG["salt"] = salt
    CONFIG["password_hash"] = hash_password(new_pw, salt)
    CONFIG["default_password_changed"] = True
    save_config(CONFIG)
    ctx.send_json({"ok": True})
