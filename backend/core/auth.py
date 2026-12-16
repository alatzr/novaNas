"""Authentication, signed session/media tokens, and WAN guard helpers."""

import hashlib
import hmac
import os
import threading
import time
from http import cookies

from .config import CONFIG, hash_password, save_config

DEFAULT_BILLS_PIN = "0000"
BILLS_UNLOCK_COOKIE = "novanas_bills_unlock"
BILLS_UNLOCK_TTL = 1200  # 20 minutes (also cleared on leaving bills page or manual lock)

_bills_auth_lock = threading.Lock()
_bills_fail_state = {"count": 0, "blocked_until": 0.0}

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


def is_bills_default_pin_changed() -> bool:
    return bool(CONFIG.get("bills_pin_changed", False))


def _bills_pin_ver() -> str:
    ver = str(CONFIG.get("bills_pin_ver") or "").strip()
    if not ver:
        ver = "v0"
    return ver


def verify_bills_pin(pin: str) -> tuple[bool, int]:
    """Verify bills PIN with simple brute-force cooldown. Returns (ok, retry_after_sec)."""
    now = time.time()
    with _bills_auth_lock:
        if _bills_fail_state["blocked_until"] > now:
            return False, max(1, int(_bills_fail_state["blocked_until"] - now + 0.99))

    candidate = str(pin or "")
    salt = str(CONFIG.get("bills_pin_salt") or "").strip()
    pw_hash = str(CONFIG.get("bills_pin_hash") or "").strip()
    if salt and pw_hash:
        ok = hmac.compare_digest(hash_password(candidate, salt), pw_hash)
    else:
        ok = hmac.compare_digest(candidate, DEFAULT_BILLS_PIN)

    with _bills_auth_lock:
        if ok:
            _bills_fail_state["count"] = 0
            _bills_fail_state["blocked_until"] = 0.0
        else:
            _bills_fail_state["count"] += 1
            if _bills_fail_state["count"] >= 5:
                _bills_fail_state["blocked_until"] = now + 15.0
                _bills_fail_state["count"] = 0
                return False, 15
    return ok, 0


def change_bills_pin(old_pin: str, new_pin: str) -> None:
    """Validate old PIN and persist new salted PBKDF2 hash + rotate version nonce."""
    ok, retry_after = verify_bills_pin(old_pin)
    if retry_after > 0:
        raise PermissionError(f"密码错误次数过多，请 {retry_after} 秒后再试")
    if not ok:
        raise ValueError("当前账单密码不正确")
    clean = str(new_pin or "").strip()
    if len(clean) < 4 or len(clean) > 32:
        raise ValueError("新密码长度需为 4～32 位")
    salt = os.urandom(16).hex()
    CONFIG["bills_pin_salt"] = salt
    CONFIG["bills_pin_hash"] = hash_password(clean, salt)
    CONFIG["bills_pin_changed"] = True
    CONFIG["bills_pin_ver"] = os.urandom(6).hex()
    save_config(CONFIG)


def make_bills_unlock_token(exp_ts: int | None = None) -> str:
    if exp_ts is None:
        exp_ts = int(time.time()) + BILLS_UNLOCK_TTL
    ver = _bills_pin_ver()
    payload = f"bills:{exp_ts}:{ver}"
    sig = hmac.new(
        CONFIG["secret"].encode("utf-8"), payload.encode("utf-8"), hashlib.sha256
    ).hexdigest()
    return f"{exp_ts}.{ver}.{sig}"


def verify_bills_unlock_token(token: str) -> bool:
    if not token or token.count(".") != 2:
        return False
    exp_s, ver, _ = token.split(".", 2)
    try:
        exp_ts = int(exp_s)
    except ValueError:
        return False
    if exp_ts < int(time.time()):
        return False
    if ver != _bills_pin_ver():
        return False
    expected = make_bills_unlock_token(exp_ts)
    return hmac.compare_digest(token, expected)


def is_bills_unlocked_headers(headers) -> bool:
    cookie_hdr = headers.get("Cookie", "") if headers else ""
    if not cookie_hdr:
        return False
    c = cookies.SimpleCookie()
    try:
        c.load(cookie_hdr)
    except Exception:
        return False
    morsel = c.get(BILLS_UNLOCK_COOKIE)
    if not morsel:
        return False
    return verify_bills_unlock_token(morsel.value)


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
    "DEFAULT_BILLS_PIN",
    "BILLS_UNLOCK_COOKIE",
    "BILLS_UNLOCK_TTL",
    "is_bills_default_pin_changed",
    "verify_bills_pin",
    "change_bills_pin",
    "make_bills_unlock_token",
    "verify_bills_unlock_token",
    "is_bills_unlocked_headers",
]
