"""Authentication, signed session/media tokens, and WAN guard helpers."""

import hashlib
import hmac
import time
from http import cookies

from .config import CONFIG, hash_password

WAN_LAN_ONLY_EXACT_PATHS = frozenset(
    {
        "/tv",
        "/tv/",
        "/tvbox",
        "/tvbox/",
        "/api/tv/home",
        "/api/iptv/playlist.m3u",
        "/api/iptv/stream",
    }
)


def make_session_token(exp_ts: int) -> str:
    payload = f"novanas:{exp_ts}"
    sig = hmac.new(
        CONFIG["secret"].encode("utf-8"), payload.encode("utf-8"), hashlib.sha256
    ).hexdigest()
    return f"{exp_ts}.{sig}"


def verify_session_token(token: str) -> bool:
    if not token or "." not in token:
        return False
    parts = token.split(".", 1)
    try:
        exp_ts = int(parts[0])
    except ValueError:
        return False
    if exp_ts < int(time.time()):
        return False
    expected = make_session_token(exp_ts)
    return hmac.compare_digest(token, expected)


def make_media_token(rel_path: str, exp_ts: int) -> str:
    payload = f"media:{rel_path}:{exp_ts}"
    sig = hmac.new(
        CONFIG["secret"].encode("utf-8"), payload.encode("utf-8"), hashlib.sha256
    ).hexdigest()[:24]
    return f"{exp_ts}.{sig}"


def verify_media_token(rel_path: str, token: str) -> bool:
    if not token or "." not in token:
        return False
    parts = token.split(".", 1)
    try:
        exp_ts = int(parts[0])
    except ValueError:
        return False
    if exp_ts < int(time.time()):
        return False
    return hmac.compare_digest(token, make_media_token(rel_path, exp_ts))


def verify_password(password: str) -> bool:
    return hmac.compare_digest(
        hash_password(password, CONFIG["salt"]), CONFIG["password_hash"]
    )


def is_authenticated_headers(headers) -> bool:
    cookie_hdr = headers.get("Cookie", "")
    if not cookie_hdr:
        return False
    c = cookies.SimpleCookie()
    try:
        c.load(cookie_hdr)
    except Exception:
        return False
    morsel = c.get("novanas_session")
    if not morsel:
        return False
    return verify_session_token(morsel.value)


def is_wan_request(headers) -> bool:
    return bool(headers.get("CF-Connecting-IP") or headers.get("X-Real-IP"))


def is_wan_protected_lan_path(path: str) -> bool:
    return path in WAN_LAN_ONLY_EXACT_PATHS or path.startswith("/api/tvbox/")


__all__ = [
    "hash_password",
    "make_session_token",
    "verify_session_token",
    "make_media_token",
    "verify_media_token",
    "verify_password",
    "is_authenticated_headers",
    "is_wan_request",
    "is_wan_protected_lan_path",
    "WAN_LAN_ONLY_EXACT_PATHS",
]
