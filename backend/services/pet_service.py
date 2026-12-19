"""Smart Pet Hub service (萌宠管家) for NovaNAS.

Integrates:
  1. CATLINK Cloud API (FRESH2-Standard / CL-FD-01 automatic feeder & cat health stats)
     - Pure-Python stdlib RSA-1024 PKCS#1 v1.5 password encryption (zero external deps!)
     - MD5 request signing, auto token refresh on returnCode 1002
     - Live feeder detail (bowl weight, food/power/lock/light status, desiccant, errors),
       recent feeding logs, cat daily summary, and 1-tap remote manual feeding.
  2. PetGravity (宠有引力) Cloud API (倾倒式智能饮水机 2S + ESP32 Wi-Fi/BLE Gateway)
     - Real-time gateway online heartbeat via /common/mqttClientOnline
     - Official SMS code login (/user/getLoginSmsCode + /user/loginWithSms) or direct token
     - Live room/gateway/fountain discovery (/device/getScreenV2), today's water intake &
       fountain tank telemetry (/device/water/todayWaterDeviceDataV2), settings read/write
       (/device/water/getSetting & /device/water/saveSetting), event log & pet profiles.

All credentials & tokens are stored strictly in gitignored `pet_config.json` (chmod 600).
"""

from __future__ import annotations

import base64
import concurrent.futures
import datetime
import hashlib
import json
import os
import re
import socket
import ssl
import struct
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

from ..atomic_io import save_json_file
from ..core.config import DATA_DIR

PET_CONFIG_PATH = os.path.join(DATA_DIR, "pet_config.json")

_lock = threading.RLock()
_cache_lock = threading.Lock()
_overview_cache: Dict[str, Any] = {}
_overview_cache_ts: float = 0.0
_CACHE_TTL_SEC = 15.0

# ---------------------------------------------------------------------------
# CATLINK protocol constants (compatible with hasscc/catlink & CL-FD-01)
# ---------------------------------------------------------------------------
CATLINK_API_SERVERS: Dict[str, str] = {
    "global": "https://app.catlinks.cn/api/",
    "china": "https://app-sh.catlinks.cn/api/",
    "singapore": "https://app-sgp.catlinks.cn/api/",
    "usa": "https://app-usa.catlinks.cn/api/",
}
CATLINK_SIGN_KEY = "00109190907746a7ad0e2139b6d09ce47551770157fe4ac5922f3a5454c82712"
CATLINK_RSA_PUBLIC_KEY_B64 = (
    "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQCCA9I+iEl2AI8dnhdwwxPxHVK8iNAt6aTq6UhNsLsguWS5qtbLnuGz2RQdfNS"
    "aKSU2B6D/vE2gb1fM6f1A5cKndqF/riWGWn1EfL3FFQZduOTxoA0RTQzhrTa5LHcJ/an/NuHUwShwIOij0Mf4g8faTe4FT7/HdA"
    "oK7uW0cG9mZwIDAQAB"
)

# ---------------------------------------------------------------------------
# PetGravity (宠有引力) protocol constants
# ---------------------------------------------------------------------------
PETGRAVITY_API_BASE = "https://app.ipetgravity.com"
PETGRAVITY_APP_VERSION = "1.2.2"
PETGRAVITY_MQTT_HOST = "mqtt.ipetgravity.com"
PETGRAVITY_MQTT_PORT = 1883
PETGRAVITY_MQTT_USER = "app"
PETGRAVITY_MQTT_PASS = "dppNYAsEHws7"

_pg_water_out_lock = threading.Lock()
_pg_last_water_out_ts: float = 0.0
_PG_WATER_OUT_COOLDOWN_SEC = 10.0


def _direct_opener() -> urllib.request.OpenerDirector:
    """Bypass any local proxy for direct domestic IoT cloud API requests."""
    ctx = ssl.create_default_context()
    return urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        urllib.request.HTTPSHandler(context=ctx),
    )


def _normalize_mac(mac: str) -> str:
    return re.sub(r"[^0-9A-Fa-f]", "", str(mac or "")).upper()


def _format_mac(mac: str) -> str:
    clean = _normalize_mac(mac)
    if len(clean) == 12:
        return ":".join(clean[i : i + 2] for i in range(0, 12, 2))
    return str(mac or "").strip()


def _mask_phone(phone: str) -> str:
    s = re.sub(r"\s+", "", str(phone or ""))
    if len(s) >= 7:
        return s[:3] + "****" + s[-4:]
    if len(s) >= 4:
        return s[:2] + "**" + s[-2:]
    return s


# ---------------------------------------------------------------------------
# Pure-Python ASN.1 DER SPKI + RSA PKCS#1 v1.5 Encryptor (Zero dependencies!)
# ---------------------------------------------------------------------------
def _der_read_tlv(buf: bytes, off: int) -> Tuple[int, bytes, int]:
    if off >= len(buf):
        raise ValueError("Truncated DER")
    tag = buf[off]
    off += 1
    first = buf[off]
    off += 1
    if first & 0x80:
        nbytes = first & 0x7F
        length = int.from_bytes(buf[off : off + nbytes], "big")
        off += nbytes
    else:
        length = first
    val = buf[off : off + length]
    return tag, val, off + length


def _parse_spki_rsa_pub(der_bytes: bytes) -> Tuple[int, int]:
    """Parse X.509 SubjectPublicKeyInfo DER bytes into (modulus n, exponent e)."""
    tag, seq, _ = _der_read_tlv(der_bytes, 0)
    if tag != 0x30:
        raise ValueError("Expected SPKI SEQUENCE")
    # Skip AlgorithmIdentifier SEQUENCE
    _, _, off = _der_read_tlv(seq, 0)
    # Read BIT STRING containing RSAPublicKey SEQUENCE
    tag, bitstr, _ = _der_read_tlv(seq, off)
    if tag != 0x03 or not bitstr:
        raise ValueError("Expected SPKI BIT STRING")
    rsa_der = bitstr[1:]  # skip unused-bits byte (0x00)
    tag, rsa_seq, _ = _der_read_tlv(rsa_der, 0)
    if tag != 0x30:
        raise ValueError("Expected RSAPublicKey SEQUENCE")
    t_n, n_bytes, off2 = _der_read_tlv(rsa_seq, 0)
    t_e, e_bytes, _ = _der_read_tlv(rsa_seq, off2)
    if t_n != 0x02 or t_e != 0x02:
        raise ValueError("Expected RSA INTEGERs")
    return int.from_bytes(n_bytes, "big"), int.from_bytes(e_bytes, "big")


def rsa_pkcs1v15_encrypt_b64(plaintext: bytes, pub_spki_b64: str) -> str:
    """Encrypt bytes with RSA PKCS#1 v1.5 using pure stdlib Python."""
    n, e = _parse_spki_rsa_pub(base64.b64decode(pub_spki_b64))
    k = (n.bit_length() + 7) // 8
    ps_len = k - len(plaintext) - 3
    if ps_len < 8:
        raise ValueError("Message too long for RSA key")
    ps = bytearray()
    while len(ps) < ps_len:
        chunk = os.urandom(ps_len - len(ps) + 16)
        for b in chunk:
            if b != 0:
                ps.append(b)
                if len(ps) >= ps_len:
                    break
    em = b"\x00\x02" + bytes(ps) + b"\x00" + plaintext
    c = pow(int.from_bytes(em, "big"), e, n)
    return base64.b64encode(c.to_bytes(k, "big")).decode("ascii")


def catlink_encrypt_password(password: str) -> str:
    """CATLINK password encryption: MD5(lower) -> SHA1(upper) -> RSA PKCS#1 v1.5 -> Base64."""
    pwd = str(password or "")
    if len(pwd) > 64:
        # Already RSA-encrypted Base64 string
        return pwd
    md5_hex = hashlib.md5(pwd.encode("utf-8")).hexdigest().lower()
    sha1_hex = hashlib.sha1(md5_hex.encode("utf-8")).hexdigest().upper()
    return rsa_pkcs1v15_encrypt_b64(sha1_hex.encode("utf-8"), CATLINK_RSA_PUBLIC_KEY_B64)


def catlink_sign_params(params: Dict[str, Any]) -> str:
    """CATLINK request parameter signing: sorted k=v & key=SIGN_KEY -> uppercase MD5."""
    items = sorted((str(k), str(v)) for k, v in params.items() if v is not None)
    pairs = [f"{k}={v}" for k, v in items]
    pairs.append(f"key={CATLINK_SIGN_KEY}")
    raw = "&".join(pairs)
    return hashlib.md5(raw.encode("utf-8")).hexdigest().upper()


# ---------------------------------------------------------------------------
# Persistent Config (gitignored pet_config.json, chmod 600)
# ---------------------------------------------------------------------------
def _default_config() -> Dict[str, Any]:
    return {
        "catlink": {
            "phone": "",
            "phone_iac": "86",
            "password_enc": "",
            "token": "",
            "region": "global",
            "default_portions": 1,
            "updated_at": 0,
        },
        "petgravity": {
            "phone": "",
            "token": "",
            "gateway_mac": "",
            "gateway_ip": "",
            "fountain_mac": "",
            "fountain_model": "倾倒式智能饮水机 2S",
            "updated_at": 0,
        },
    }


def load_pet_config() -> Dict[str, Any]:
    with _lock:
        cfg = _default_config()
        if os.path.isfile(PET_CONFIG_PATH):
            try:
                with open(PET_CONFIG_PATH, "r", encoding="utf-8") as f:
                    raw = json.load(f)
                if isinstance(raw, dict):
                    if isinstance(raw.get("catlink"), dict):
                        cfg["catlink"].update(raw["catlink"])
                    if isinstance(raw.get("petgravity"), dict):
                        cfg["petgravity"].update(raw["petgravity"])
            except Exception:
                pass
        return cfg


def save_pet_config(cfg: Dict[str, Any]) -> None:
    with _lock:
        save_json_file(PET_CONFIG_PATH, cfg)
        try:
            os.chmod(PET_CONFIG_PATH, 0o600)
        except OSError:
            pass
    invalidate_overview_cache()


def invalidate_overview_cache() -> None:
    global _overview_cache_ts
    with _cache_lock:
        _overview_cache_ts = 0.0


def get_public_config() -> Dict[str, Any]:
    """Return UI-safe config with passwords/tokens strictly masked."""
    cfg = load_pet_config()
    cl = cfg["catlink"]
    pg = cfg["petgravity"]
    return {
        "catlink": {
            "configured": bool(cl.get("phone") and (cl.get("password_enc") or cl.get("token"))),
            "has_token": bool(cl.get("token")),
            "phone_masked": _mask_phone(cl.get("phone", "")),
            "phone_iac": cl.get("phone_iac") or "86",
            "region": cl.get("region") or "global",
            "default_portions": int(cl.get("default_portions") or 1),
            "updated_at": cl.get("updated_at") or 0,
        },
        "petgravity": {
            "configured": bool(pg.get("token") or pg.get("gateway_mac") or pg.get("fountain_mac")),
            "logged_in": bool(pg.get("token")),
            "phone_masked": _mask_phone(pg.get("phone", "")),
            "gateway_mac": _format_mac(pg.get("gateway_mac", "")),
            "gateway_ip": str(pg.get("gateway_ip") or "").strip(),
            "fountain_mac": _format_mac(pg.get("fountain_mac", "")),
            "fountain_model": pg.get("fountain_model") or "倾倒式智能饮水机 2S",
            "updated_at": pg.get("updated_at") or 0,
        },
    }


# ---------------------------------------------------------------------------
# CATLINK Cloud Client
# ---------------------------------------------------------------------------
class CatlinkClient:
    def __init__(self, cfg: Dict[str, Any]):
        self.cfg = cfg
        self.opener = _direct_opener()

    @property
    def api_base(self) -> str:
        region = str(self.cfg.get("region") or "global").lower()
        return CATLINK_API_SERVERS.get(region, CATLINK_API_SERVERS["global"])

    def request(
        self,
        endpoint: str,
        params: Optional[Dict[str, Any]] = None,
        method: str = "GET",
        *,
        use_token: bool = True,
        retry_auth: bool = True,
        timeout: float = 12.0,
    ) -> Dict[str, Any]:
        pms: Dict[str, Any] = dict(params or {})
        pms["noncestr"] = str(int(time.time() * 1000))
        tok = str(self.cfg.get("token") or "") if use_token else ""
        if tok:
            pms["token"] = tok
        pms["sign"] = catlink_sign_params(pms)

        url = self.api_base.rstrip("/") + "/" + endpoint.lstrip("/")
        headers = {
            "language": "zh_CN",
            "User-Agent": "CATLINK/4.1.5 (iPhone; iOS 18.0; Scale/3.00)",
            "app_version": "4.1.5",
            "system_version": "18.0",
            "Accept": "application/json",
        }
        if tok:
            headers["token"] = tok

        encoded = urllib.parse.urlencode(pms)
        method_u = method.upper()
        if method_u == "GET":
            req = urllib.request.Request(f"{url}?{encoded}", headers=headers, method="GET")
        else:
            headers["Content-Type"] = "application/x-www-form-urlencoded; charset=utf-8"
            req = urllib.request.Request(url, data=encoded.encode("utf-8"), headers=headers, method="POST")

        try:
            with self.opener.open(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8", "ignore")
            data = json.loads(raw) if raw else {}
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", "ignore") if exc.fp else ""
            try:
                data = json.loads(body)
            except Exception:
                raise RuntimeError(f"CATLINK 接口 HTTP {exc.code}")
        except Exception as exc:
            raise RuntimeError(f"连接 CATLINK 云端失败：{exc}")

        if data.get("returnCode") == 1002 and retry_auth and use_token:
            if self.login():
                return self.request(endpoint, params, method, use_token=True, retry_auth=False, timeout=timeout)
        return data

    def login(self) -> bool:
        phone = str(self.cfg.get("phone") or "").strip()
        pwd_enc = str(self.cfg.get("password_enc") or "").strip()
        iac = str(self.cfg.get("phone_iac") or "86").strip().lstrip("+")
        if not phone or not pwd_enc:
            return False
        rsp = self.request(
            "login/password",
            {
                "platform": "ANDROID",
                "internationalCode": iac,
                "mobile": phone,
                "password": pwd_enc,
            },
            method="POST",
            use_token=False,
            retry_auth=False,
        )
        tok = (rsp.get("data") or {}).get("token") if isinstance(rsp.get("data"), dict) else ""
        if not tok:
            msg = rsp.get("msg") or f"returnCode={rsp.get('returnCode')}"
            raise RuntimeError(f"CATLINK 登录失败：{msg}")
        self.cfg["token"] = str(tok)
        self.cfg["updated_at"] = int(time.time())
        full = load_pet_config()
        full["catlink"].update(self.cfg)
        save_pet_config(full)
        return True

    def ensure_token(self) -> None:
        if not self.cfg.get("token"):
            if not self.login():
                raise RuntimeError("请先配置 CATLINK 账号密码")

    def list_devices(self) -> List[Dict[str, Any]]:
        self.ensure_token()
        merged: List[Dict[str, Any]] = []
        seen: set[str] = set()
        # 1. Newer union/sortedList returns FEEDER_PRO (FRESH2-Standard) AND shared devices (owner=false)!
        try:
            rsp_new = self.request("token/device/union/sortedList", {"type": "NONE"}, "GET")
            if rsp_new.get("returnCode", 0) in (0, 200, None):
                d_new = rsp_new.get("data")
                items = d_new if isinstance(d_new, list) else ((d_new or {}).get("devices") if isinstance(d_new, dict) else [])
                for item in items or []:
                    if isinstance(item, dict):
                        did = str(item.get("id") or item.get("deviceId") or "")
                        if did and did not in seen:
                            seen.add(did)
                            merged.append(item)
        except Exception:
            pass
        # 2. Also check legacy union/list/sorted for older models
        try:
            rsp = self.request("token/device/union/list/sorted", {"type": "NONE"}, "GET")
            if rsp.get("returnCode", 0) in (0, 200, None):
                d_old = (rsp.get("data") or {}).get("devices") if isinstance(rsp.get("data"), dict) else []
                for item in d_old or []:
                    if isinstance(item, dict):
                        did = str(item.get("id") or item.get("deviceId") or "")
                        if did and did not in seen:
                            seen.add(did)
                            merged.append(item)
        except Exception:
            pass
        return merged

    def get_feeder_detail(self, device_id: str, device_type: str = "FEEDER_PRO") -> Dict[str, Any]:
        self.ensure_token()
        is_pro = "PRO" in str(device_type or "").upper()
        eps = ["token/device/feederpro/detail", "token/device/feeder/detail"] if is_pro else ["token/device/feeder/detail", "token/device/feederpro/detail"]
        for ep in eps:
            try:
                rsp = self.request(ep, {"deviceId": device_id}, "GET")
                info = (rsp.get("data") or {}).get("deviceInfo") if isinstance(rsp.get("data"), dict) else None
                if rsp.get("returnCode", 0) in (0, 200, None) and isinstance(info, dict) and info:
                    return info
            except Exception:
                continue
        return {}

    def get_feeder_logs(self, device_id: str, device_type: str = "FEEDER_PRO") -> List[Dict[str, Any]]:
        self.ensure_token()
        is_pro = "PRO" in str(device_type or "").upper()
        eps = ["token/device/feederpro/stats/log/top5", "token/device/feeder/stats/log/top5"] if is_pro else ["token/device/feeder/stats/log/top5", "token/device/feederpro/stats/log/top5"]
        for ep in eps:
            try:
                rsp = self.request(ep, {"deviceId": device_id}, "GET")
                logs = (rsp.get("data") or {}).get("feederLogTop5") if isinstance(rsp.get("data"), dict) else None
                if rsp.get("returnCode", 0) in (0, 200, None) and isinstance(logs, list):
                    return logs
            except Exception:
                continue
        return []

    def feed_now(self, device_id: str, portions: int = 1, device_type: str = "FEEDER_PRO") -> Dict[str, Any]:
        self.ensure_token()
        is_pro = "PRO" in str(device_type or "").upper()
        if is_pro:
            n = max(1, min(5, int(portions or 1)))
            rsp = self.request(
                "token/device/feederpro/v2/foodOut",
                {"deviceId": device_id, "foodOutNum": n},
                "POST",
            )
        else:
            n = max(1, min(10, int(portions or 1)))
            rsp = self.request(
                "token/device/feeder/foodOut",
                {"deviceId": device_id, "footOutNum": n},
                "POST",
            )
        code = rsp.get("returnCode", 0)
        if code not in (0, 200, None):
            raise RuntimeError(rsp.get("msg") or f"出粮失败 (code={code})")
        return rsp

    def control_feeder_pro(self, device_id: str, action: str, value: Any = None) -> Dict[str, Any]:
        self.ensure_token()
        act = str(action or "").strip().lower()
        if act == "key_lock":
            flag = "true" if bool(value) else "false"
            rsp = self.request(
                "token/device/feederpro/keyLock/setting",
                {"deviceId": device_id, "lockStatus": flag},
                "POST",
            )
        elif act == "all_timing":
            flag = "true" if bool(value) else "false"
            rsp = self.request(
                "token/device/feederpro/allTimingToggle",
                {"deviceId": device_id, "enable": flag},
                "POST",
            )
        elif act == "night_mode":
            flag = "true" if bool(value) else "false"
            rsp = self.request(
                "token/device/feederpro/nightmode",
                {"deviceId": device_id, "switchFlag": flag, "startTime": "22:00", "endTime": "07:00"},
                "POST",
            )
        elif act == "desiccant_reset":
            rsp = self.request(
                "token/device/feederpro/desiccant/reset",
                {"deviceId": device_id},
                "POST",
            )
        else:
            raise ValueError(f"不支持的喂粮机操作: {action}")
        code = rsp.get("returnCode", 0)
        if code not in (0, 200, None):
            raise RuntimeError(rsp.get("msg") or f"控制失败 (code={code})")
        return rsp

    def get_cats_today(self) -> List[Dict[str, Any]]:
        self.ensure_token()
        try:
            rsp = self.request("token/pet/health/v3/cats", {"timezoneId": "Asia/Shanghai"}, "GET")
            cats = (rsp.get("data") or {}).get("cats") or []
        except Exception:
            return []
        today = datetime.date.today().isoformat()
        enriched: List[Dict[str, Any]] = []
        for c in cats[:6]:
            if not isinstance(c, dict):
                continue
            item = {
                "id": str(c.get("id") or c.get("petId") or ""),
                "name": str(c.get("petName") or c.get("name") or "猫咪"),
                "avatar": str(c.get("avatar") or c.get("headImg") or ""),
                "weight": c.get("weight"),
                "gender": c.get("gender"),
                "summary": {},
            }
            if item["id"]:
                try:
                    sr = self.request(
                        "token/pet/health/v3/summarySimple",
                        {"petId": item["id"], "date": today, "timezoneId": "Asia/Shanghai", "sport": 1},
                        "GET",
                    )
                    if isinstance(sr.get("data"), dict):
                        item["summary"] = sr["data"]
                except Exception:
                    pass
            enriched.append(item)
        return enriched


# ---------------------------------------------------------------------------
# PetGravity (宠有引力) Cloud Client
# ---------------------------------------------------------------------------
class PetGravityClient:
    def __init__(self, cfg: Dict[str, Any]):
        self.cfg = cfg
        self.opener = _direct_opener()

    def _headers(self, use_token: bool = True, json_body: bool = False) -> Dict[str, str]:
        h = {
            "Accept": "application/json",
            "User-Agent": f"PetGravity/{PETGRAVITY_APP_VERSION} (Android)",
            "app-version": PETGRAVITY_APP_VERSION,
        }
        if json_body:
            h["Content-Type"] = "application/json; charset=utf-8"
        tok = str(self.cfg.get("token") or "").strip() if use_token else ""
        if tok:
            h["token"] = tok
            h["Authorization"] = f"Bearer {tok}"
        return h

    def request(
        self,
        path: str,
        *,
        method: str = "GET",
        query: Optional[Dict[str, Any]] = None,
        json_data: Optional[Dict[str, Any]] = None,
        use_token: bool = True,
        timeout: float = 10.0,
    ) -> Dict[str, Any]:
        url = PETGRAVITY_API_BASE.rstrip("/") + "/" + path.lstrip("/")
        if query:
            qs = urllib.parse.urlencode({k: v for k, v in query.items() if v is not None})
            sep = "&" if "?" in url else "?"
            url = f"{url}{sep}{qs}"
        body = json.dumps(json_data, ensure_ascii=False).encode("utf-8") if json_data is not None else None
        req = urllib.request.Request(
            url,
            data=body,
            headers=self._headers(use_token=use_token, json_body=(body is not None)),
            method=method.upper(),
        )
        try:
            with self.opener.open(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8", "ignore")
            return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", "ignore") if exc.fp else ""
            try:
                return json.loads(err_body)
            except Exception:
                raise RuntimeError(f"宠有引力接口 HTTP {exc.code}")
        except Exception as exc:
            raise RuntimeError(f"连接宠有引力云端失败：{exc}")

    def check_gateway_online(self, gateway_mac: str) -> Optional[bool]:
        clean = _normalize_mac(gateway_mac).lower()
        if not clean:
            return None
        client_id = f"gateway-{clean}"
        try:
            rsp = self.request(
                "/common/mqttClientOnline",
                method="GET",
                query={"clientIds": client_id},
                use_token=False,
                timeout=6.0,
            )
            data = rsp.get("data")
            if isinstance(data, dict) and client_id in data:
                return bool(data[client_id])
        except Exception:
            pass
        return None

    def send_sms_code(self, phone: str) -> Dict[str, Any]:
        p = re.sub(r"\s+", "", str(phone or ""))
        if not re.match(r"^\d{6,15}$", p):
            raise ValueError("请输入正确的手机号")
        rsp = self.request("/user/getLoginSmsCode", method="POST", query={"phone": p}, use_token=False)
        if rsp.get("code") != 200:
            # Fallback to GET if server expects GET for certain accounts
            rsp2 = self.request("/user/getLoginSmsCode", method="GET", query={"phone": p}, use_token=False)
            if rsp2.get("code") == 200:
                rsp = rsp2
            else:
                raise RuntimeError(rsp.get("msg") or f"发送验证码失败 (code={rsp.get('code')})")
        return {"ok": True, "msg": rsp.get("msg") or "验证码已发送"}

    def login_with_sms(self, phone: str, code: str) -> str:
        p = re.sub(r"\s+", "", str(phone or ""))
        c = re.sub(r"\s+", "", str(code or ""))
        if not p or not c:
            raise ValueError("请输入手机号和短信验证码")
        rsp = self.request(
            "/user/loginWithSms",
            method="POST",
            query={"phone": p, "code": c},
            use_token=False,
        )
        if rsp.get("code") != 200:
            raise RuntimeError(rsp.get("msg") or f"验证码登录失败 (code={rsp.get('code')})")
        data = rsp.get("data")
        tok = ""
        if isinstance(data, str):
            tok = data.strip()
        elif isinstance(data, dict):
            for k in ("token", "accessToken", "userToken", "jwt"):
                if data.get(k):
                    tok = str(data[k]).strip()
                    break
        if not tok:
            raise RuntimeError("登录成功但未解析到有效令牌，请重试")
        return tok

    def _extract_devices_from_screens(self, obj: Any) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        """Recursively collect gateways and water fountains from /device/getScreenV2."""
        gateways: List[Dict[str, Any]] = []
        fountains: List[Dict[str, Any]] = []
        seen_gw: set[str] = set()
        seen_ft: set[str] = set()

        def walk(node: Any):
            if isinstance(node, list):
                for item in node:
                    walk(item)
                return
            if not isinstance(node, dict):
                return
            mac = _normalize_mac(node.get("deviceMac") or node.get("mac") or node.get("gatewayMac") or "")
            dtype = str(node.get("deviceType") or node.get("type") or node.get("productType") or "").upper()
            dname = str(node.get("deviceName") or node.get("name") or "")
            did = str(node.get("deviceId") or node.get("id") or "")
            is_gw = "GATEWAY" in dtype or "网关" in dname or (mac and mac == _normalize_mac(self.cfg.get("gateway_mac", "")))
            is_water = (
                "WATER" in dtype
                or "饮水" in dname
                or (mac and mac == _normalize_mac(self.cfg.get("fountain_mac", "")))
                or ("cleanWater" in node)
                or ("waterPumpVolume" in node)
                or ("drinkVolume" in node)
            )
            if is_gw and (did or mac):
                key = did or mac
                if key not in seen_gw:
                    seen_gw.add(key)
                    gateways.append(node)
            elif is_water and (did or mac):
                key = did or mac
                if key not in seen_ft:
                    seen_ft.add(key)
                    fountains.append(node)
            for v in node.values():
                if isinstance(v, (dict, list)):
                    walk(v)

        walk(obj)
        return gateways, fountains

    def fetch_overview(self) -> Dict[str, Any]:
        gw_mac = _normalize_mac(self.cfg.get("gateway_mac", ""))
        ft_mac = _normalize_mac(self.cfg.get("fountain_mac", ""))
        gw_online = self.check_gateway_online(gw_mac) if gw_mac else None
        result: Dict[str, Any] = {
            "configured": bool(self.cfg.get("token") or gw_mac or ft_mac),
            "logged_in": bool(self.cfg.get("token")),
            "gateway": {
                "mac": _format_mac(gw_mac),
                "ip": str(self.cfg.get("gateway_ip") or "").strip(),
                "online": gw_online,
            },
            "fountain": {
                "mac": _format_mac(ft_mac),
                "model": self.cfg.get("fountain_model") or "倾倒式智能饮水机 2S",
                "name": self.cfg.get("fountain_model") or "倾倒式智能饮水机 2S",
                "device_id": "",
                "online": gw_online,
                "today": {},
                "settings": {},
                "events": [],
                "raw": {},
            },
            "pets": [],
            "error": "",
        }
        if not self.cfg.get("token"):
            return result

        try:
            screen_rsp = self.request("/device/getScreenV2", method="GET")
            if screen_rsp.get("code") == 401:
                result["logged_in"] = False
                result["error"] = "宠有引力登录已过期，请重新验证登录"
                return result
            if screen_rsp.get("code") not in (200, 0, None):
                result["error"] = screen_rsp.get("msg") or f"获取设备失败 (code={screen_rsp.get('code')})"
                return result

            gws, fountains = self._extract_devices_from_screens(screen_rsp.get("data"))
            scene_id = ""
            sc_data = screen_rsp.get("data")
            if isinstance(sc_data, dict) and isinstance(sc_data.get("screens"), list) and sc_data["screens"]:
                scene_id = str(sc_data["screens"][0].get("sceneId") or "")
            if gws:
                gw0 = gws[0]
                detected_gw_mac = _normalize_mac(gw0.get("deviceMac") or gw0.get("mac") or gw0.get("gatewayMac") or gw_mac)
                if detected_gw_mac:
                    result["gateway"]["mac"] = _format_mac(detected_gw_mac)
                    if result["gateway"]["online"] is None:
                        result["gateway"]["online"] = self.check_gateway_online(detected_gw_mac)
                result["gateway"]["name"] = gw0.get("deviceName") or gw0.get("name") or "蓝牙 Wi-Fi 网关"
                result["gateway"]["firmware"] = gw0.get("firmwareVersion") or gw0.get("version") or ""

            chosen_ft = None
            if ft_mac:
                for f in fountains:
                    if _normalize_mac(f.get("deviceMac") or f.get("mac") or "") == ft_mac:
                        chosen_ft = f
                        break
            if chosen_ft is None and fountains:
                chosen_ft = fountains[0]

            if chosen_ft:
                fid = str(chosen_ft.get("deviceId") or chosen_ft.get("id") or "")
                fmac = _normalize_mac(chosen_ft.get("deviceMac") or chosen_ft.get("mac") or ft_mac)
                result["fountain"]["device_id"] = fid
                result["fountain"]["mac"] = _format_mac(fmac)
                result["fountain"]["name"] = chosen_ft.get("deviceName") or chosen_ft.get("name") or result["fountain"]["name"]
                if "online" in chosen_ft:
                    result["fountain"]["online"] = bool(chosen_ft.get("online"))
                elif "onlineStatus" in chosen_ft:
                    result["fountain"]["online"] = str(chosen_ft.get("onlineStatus")).lower() in ("1", "true", "online")
                result["fountain"]["raw"] = chosen_ft

                if fid:
                    try:
                        td_rsp = self.request("/device/water/todayWaterDeviceDataV2", method="GET", query={"deviceId": fid})
                        if td_rsp.get("code") == 200 and isinstance(td_rsp.get("data"), dict):
                            result["fountain"]["today"] = td_rsp["data"]
                    except Exception:
                        pass
                    try:
                        ev_rsp = self.request(
                            "/device/getDeviceEventListV2",
                            method="POST",
                            json_data={"deviceId": fid, "pageNum": 1, "pageSize": 10},
                        )
                        if ev_rsp.get("code") == 200:
                            ev_data = ev_rsp.get("data")
                            if isinstance(ev_data, list):
                                result["fountain"]["events"] = ev_data[:10]
                            elif isinstance(ev_data, dict):
                                for k in ("records", "list", "events", "items"):
                                    if isinstance(ev_data.get(k), list):
                                        result["fountain"]["events"] = ev_data[k][:10]
                                        break
                    except Exception:
                        pass
                if scene_id:
                    try:
                        an_rsp = self.request("/device/getDrinkAnalysis", method="GET", query={"sceneId": scene_id})
                        if an_rsp.get("code") == 200 and isinstance(an_rsp.get("data"), dict):
                            result["fountain"]["analysis"] = an_rsp["data"]
                    except Exception:
                        pass
                if fmac:
                    try:
                        st_rsp = self.request("/device/water/getSetting", method="GET", query={"deviceMac": fmac})
                        if st_rsp.get("code") == 200 and isinstance(st_rsp.get("data"), dict):
                            inner = st_rsp["data"].get("data")
                            result["fountain"]["settings"] = inner if isinstance(inner, dict) else st_rsp["data"]
                    except Exception:
                        pass

            try:
                pets_rsp = self.request("/pet/getAllPetsV2", method="GET")
                if pets_rsp.get("code") == 200 and isinstance(pets_rsp.get("data"), list):
                    result["pets"] = pets_rsp["data"][:8]
            except Exception:
                pass
        except Exception as exc:
            result["error"] = str(exc)
        return result

    def save_setting(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        if not self.cfg.get("token"):
            raise RuntimeError("请先登录宠有引力账号")
        rsp = self.request("/device/water/saveSetting", method="POST", json_data=payload)
        if rsp.get("code") not in (200, 0, None):
            raise RuntimeError(rsp.get("msg") or f"保存饮水机设置失败 (code={rsp.get('code')})")
        return rsp


# ---------------------------------------------------------------------------
# High-Level Service Actions (Used by pet.py Router & AI Assistant)
# ---------------------------------------------------------------------------
def _fetch_catlink_overview(cl_cfg: Dict[str, Any]) -> Dict[str, Any]:
    out: Dict[str, Any] = {
        "configured": bool(cl_cfg.get("phone") and (cl_cfg.get("password_enc") or cl_cfg.get("token"))),
        "online": False,
        "devices": [],
        "feeders": [],
        "cats": [],
        "error": "",
    }
    if not out["configured"]:
        return out
    try:
        client = CatlinkClient(dict(cl_cfg))
        devs = client.list_devices()
        out["devices"] = devs
        feeders: List[Dict[str, Any]] = []
        for d in devs:
            if not isinstance(d, dict):
                continue
            dtype = str(d.get("deviceType") or "").upper()
            model = str(d.get("model") or d.get("deviceModel") or "").upper()
            did = str(d.get("id") or d.get("deviceId") or "")
            if not did:
                continue
            is_feeder = ("FEEDER" in dtype) or ("FD" in model) or ("FRESH" in str(d.get("deviceName") or "").upper())
            if is_feeder:
                detail = {}
                logs = []
                try:
                    detail = client.get_feeder_detail(did, dtype)
                except Exception:
                    pass
                try:
                    logs = client.get_feeder_logs(did, dtype)
                except Exception:
                    pass
                online = bool(detail.get("online", d.get("online", True)))
                if online:
                    out["online"] = True
                feeders.append({
                    "id": did,
                    "device_type": dtype or "FEEDER_PRO",
                    "name": detail.get("deviceName") or d.get("deviceName") or "CATLINK 喂粮机",
                    "model": detail.get("model") or d.get("model") or "CL-FD-01",
                    "mac": detail.get("mac") or d.get("mac") or "",
                    "firmware": detail.get("firmwareVersion") or d.get("firmwareVersion") or "",
                    "online": online,
                    "owner": bool(d.get("owner", detail.get("master") == 1)),
                    "weight": detail.get("weight"),
                    "total_balance_desc": detail.get("totalBalanceDesc") or "",
                    "total_food_intake": detail.get("totalFoodIntake"),
                    "weight_of_unit": detail.get("weightOfUnit") or 10,
                    "max_food_out": detail.get("maxFoodOutNumber") or 5,
                    "food_out_status": detail.get("foodOutStatus") or "",
                    "auto_fill_status": detail.get("autoFillStatus") or "",
                    "indicator_light": detail.get("indicatorLightStatus") or "",
                    "breath_light": detail.get("breathLightStatus"),
                    "power_supply": detail.get("powerSupplyStatus") or "",
                    "key_lock": bool(detail.get("keyLockStatus")) or bool(detail.get("lockStatus")),
                    "night_mode": bool(detail.get("nightModeFlag")) or bool(detail.get("nightModelStatus")),
                    "all_timing_toggle": bool(detail.get("allTimingToggle")),
                    "timings": detail.get("timings") if isinstance(detail.get("timings"), list) else [],
                    "error_msg": detail.get("currentErrorMessage") or detail.get("error") or "",
                    "desiccant_days": detail.get("desiccantCountdown") if "desiccantCountdown" in detail else detail.get("dryingAgentCountdown"),
                    "logs": logs[:8],
                    "raw": detail,
                })
        out["feeders"] = feeders
        out["cats"] = client.get_cats_today()
    except Exception as exc:
        out["error"] = str(exc)
    return out


def get_pets_overview(force: bool = False) -> Dict[str, Any]:
    global _overview_cache, _overview_cache_ts
    now = time.monotonic()
    if not force:
        with _cache_lock:
            if _overview_cache and (now - _overview_cache_ts) < _CACHE_TTL_SEC:
                return _overview_cache

    cfg = load_pet_config()
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        f_cl = pool.submit(_fetch_catlink_overview, cfg["catlink"])
        f_pg = pool.submit(PetGravityClient(dict(cfg["petgravity"])).fetch_overview)
        cl_res = f_cl.result()
        pg_res = f_pg.result()

    snap = {
        "ok": True,
        "updated_at": int(time.time()),
        "config": get_public_config(),
        "catlink": cl_res,
        "petgravity": pg_res,
    }
    with _cache_lock:
        _overview_cache = snap
        _overview_cache_ts = time.monotonic()
    return snap


def save_catlink_config(
    phone: str,
    password: str = "",
    *,
    phone_iac: str = "86",
    region: str = "global",
    default_portions: int = 1,
) -> Dict[str, Any]:
    cfg = load_pet_config()
    cl = cfg["catlink"]
    clean_phone = re.sub(r"\s+", "", str(phone or ""))
    if not clean_phone:
        raise ValueError("请输入 CATLINK 账号手机号")
    cl["phone"] = clean_phone
    cl["phone_iac"] = re.sub(r"[^0-9]", "", str(phone_iac or "86")) or "86"
    cl["region"] = region if region in CATLINK_API_SERVERS else "global"
    cl["default_portions"] = max(1, min(10, int(default_portions or 1)))
    if password:
        cl["password_enc"] = catlink_encrypt_password(password)
        cl["token"] = ""
    elif not cl.get("password_enc") and not cl.get("token"):
        raise ValueError("首次绑定请输入 CATLINK 密码")

    # Immediately verify login against CATLINK cloud
    client = CatlinkClient(dict(cl))
    client.login()
    cl["token"] = client.cfg["token"]
    cl["updated_at"] = int(time.time())
    save_pet_config(cfg)
    return get_pets_overview(force=True)


def disconnect_catlink() -> Dict[str, Any]:
    cfg = load_pet_config()
    cfg["catlink"] = _default_config()["catlink"]
    save_pet_config(cfg)
    return get_pets_overview(force=True)


def _resolve_catlink_feeder(client: CatlinkClient, device_id: str = "") -> Tuple[str, str]:
    devs = client.list_devices()
    target_id = str(device_id or "").strip()
    for d in devs:
        if not isinstance(d, dict):
            continue
        did = str(d.get("id") or d.get("deviceId") or "")
        dtype = str(d.get("deviceType") or "").upper()
        model = str(d.get("model") or "").upper()
        if target_id and did == target_id:
            return did, dtype or "FEEDER_PRO"
        if not target_id and ("FEEDER" in dtype or "FD" in model):
            return did, dtype or "FEEDER_PRO"
    if target_id:
        return target_id, "FEEDER_PRO"
    raise RuntimeError("未找到可用的 CATLINK 喂粮机设备")


def trigger_catlink_feed(device_id: str = "", portions: int = 1) -> Dict[str, Any]:
    cfg = load_pet_config()
    cl = cfg["catlink"]
    if not (cl.get("phone") and (cl.get("password_enc") or cl.get("token"))):
        raise RuntimeError("请先绑定 CATLINK 喂粮机账号")
    client = CatlinkClient(dict(cl))
    target_id, dtype = _resolve_catlink_feeder(client, device_id)
    max_p = 5 if "PRO" in dtype else 10
    n = max(1, min(max_p, int(portions or cl.get("default_portions") or 1)))
    rsp = client.feed_now(target_id, n, device_type=dtype)
    invalidate_overview_cache()
    overview = get_pets_overview(force=True)
    return {"ok": True, "device_id": target_id, "portions": n, "result": rsp, "overview": overview}


def control_catlink_feeder(action: str, value: Any = None, device_id: str = "") -> Dict[str, Any]:
    cfg = load_pet_config()
    cl = cfg["catlink"]
    if not (cl.get("phone") and (cl.get("password_enc") or cl.get("token"))):
        raise RuntimeError("请先绑定 CATLINK 喂粮机账号")
    client = CatlinkClient(dict(cl))
    target_id, _ = _resolve_catlink_feeder(client, device_id)
    rsp = client.control_feeder_pro(target_id, action, value)
    invalidate_overview_cache()
    overview = get_pets_overview(force=True)
    return {"ok": True, "device_id": target_id, "action": action, "result": rsp, "overview": overview}


def save_petgravity_config(
    *,
    gateway_mac: str = "",
    gateway_ip: str = "",
    fountain_mac: str = "",
    fountain_model: str = "",
    token: str = "",
) -> Dict[str, Any]:
    cfg = load_pet_config()
    pg = cfg["petgravity"]
    if gateway_mac is not None and str(gateway_mac).strip():
        pg["gateway_mac"] = _normalize_mac(gateway_mac)
    if gateway_ip is not None and str(gateway_ip).strip():
        pg["gateway_ip"] = str(gateway_ip).strip()
    if fountain_mac is not None and str(fountain_mac).strip():
        pg["fountain_mac"] = _normalize_mac(fountain_mac)
    if fountain_model is not None and str(fountain_model).strip():
        pg["fountain_model"] = str(fountain_model).strip()
    if token is not None and str(token).strip():
        pg["token"] = str(token).strip()
    pg["updated_at"] = int(time.time())
    save_pet_config(cfg)
    return get_pets_overview(force=True)


def send_petgravity_sms(phone: str) -> Dict[str, Any]:
    cfg = load_pet_config()
    client = PetGravityClient(dict(cfg["petgravity"]))
    return client.send_sms_code(phone)


def login_petgravity_sms(phone: str, code: str) -> Dict[str, Any]:
    cfg = load_pet_config()
    client = PetGravityClient(dict(cfg["petgravity"]))
    tok = client.login_with_sms(phone, code)
    cfg["petgravity"]["phone"] = re.sub(r"\s+", "", str(phone or ""))
    cfg["petgravity"]["token"] = tok
    cfg["petgravity"]["updated_at"] = int(time.time())
    save_pet_config(cfg)
    return get_pets_overview(force=True)


def _deep_merge(base: Dict[str, Any], patch: Dict[str, Any]) -> Dict[str, Any]:
    out = dict(base)
    for k, v in patch.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = v
    return out


# ---------------------------------------------------------------------------
# PetGravity Zero-Dependency MQTT 5.0 Gateway Control Client
# ---------------------------------------------------------------------------
def _mqtt_enc_vbi(n: int) -> bytes:
    out = bytearray()
    while True:
        b = n % 128
        n //= 128
        if n > 0:
            b |= 0x80
        out.append(b)
        if n == 0:
            break
    return bytes(out)


def _mqtt_enc_str(s: str) -> bytes:
    b = s.encode("utf-8")
    return struct.pack("!H", len(b)) + b


def _mqtt_recv_exact(sock: socket.socket, n: int) -> bytes:
    buf = bytearray()
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise EOFError("MQTT socket closed")
        buf.extend(chunk)
    return bytes(buf)


def _mqtt_read_packet(sock: socket.socket) -> Tuple[int, bytes]:
    hdr = _mqtt_recv_exact(sock, 1)[0]
    mult = 1
    rem_len = 0
    for _ in range(4):
        b = _mqtt_recv_exact(sock, 1)[0]
        rem_len += (b & 0x7F) * mult
        if (b & 0x80) == 0:
            break
        mult *= 128
    body = _mqtt_recv_exact(sock, rem_len) if rem_len > 0 else b""
    return hdr, body


def _mqtt5_decode_publish(hdr: int, body: bytes) -> Tuple[str, bytes]:
    pos = 0
    tlen = struct.unpack_from("!H", body, pos)[0]
    pos += 2
    topic = body[pos : pos + tlen].decode("utf-8", "ignore")
    pos += tlen
    qos = (hdr >> 1) & 0x03
    if qos > 0:
        pos += 2  # packet identifier
    # Skip MQTT 5.0 property length (VBI)
    mult = 1
    prop_len = 0
    for _ in range(4):
        b = body[pos]
        pos += 1
        prop_len += (b & 0x7F) * mult
        if (b & 0x80) == 0:
            break
        mult *= 128
    pos += prop_len
    return topic, body[pos:]


class PetGravityMqttClient:
    """Minimal pure-stdlib MQTT 5.0 client for PetGravity Bluetooth Wi-Fi Gateway."""

    def __init__(
        self,
        host: str = PETGRAVITY_MQTT_HOST,
        port: int = PETGRAVITY_MQTT_PORT,
        user: str = PETGRAVITY_MQTT_USER,
        password: str = PETGRAVITY_MQTT_PASS,
    ):
        self.host = host
        self.port = port
        self.user = user
        self.password = password
        self._mid = 1

    def _next_mid(self) -> int:
        self._mid = (self._mid % 60000) + 1
        return self._mid

    def _connect(self, timeout: float = 6.0) -> socket.socket:
        cid = f"novanas_pg_{os.getpid()}_{int(time.time() * 1000) % 100000}"
        var = _mqtt_enc_str("MQTT") + bytes([5, 0xC2]) + struct.pack("!H", 30) + b"\x00"
        payload = _mqtt_enc_str(cid) + _mqtt_enc_str(self.user) + _mqtt_enc_str(self.password)
        rem = var + payload
        sock = socket.create_connection((self.host, self.port), timeout=timeout)
        sock.settimeout(timeout)
        sock.sendall(b"\x10" + _mqtt_enc_vbi(len(rem)) + rem)
        hdr, body = _mqtt_read_packet(sock)
        if (hdr >> 4) != 2 or len(body) < 2 or body[1] != 0x00:
            sock.close()
            code = body[1] if len(body) >= 2 else -1
            raise RuntimeError(f"宠有引力网关 MQTT 认证失败 (reason={code})")
        return sock

    def _subscribe(self, sock: socket.socket, topics: List[str]) -> None:
        mid = self._next_mid()
        body = struct.pack("!H", mid) + b"\x00"
        for t in topics:
            body += _mqtt_enc_str(t) + b"\x01"
        sock.sendall(b"\x82" + _mqtt_enc_vbi(len(body)) + body)
        deadline = time.monotonic() + 4.0
        while time.monotonic() < deadline:
            sock.settimeout(max(0.2, deadline - time.monotonic()))
            hdr, _ = _mqtt_read_packet(sock)
            if (hdr >> 4) == 9:  # SUBACK
                return

    def _publish_qos1(self, sock: socket.socket, topic: str, payload_obj: Dict[str, Any]) -> int:
        mid = self._next_mid()
        raw = json.dumps(payload_obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        body = _mqtt_enc_str(topic) + struct.pack("!H", mid) + b"\x00" + raw
        sock.sendall(b"\x32" + _mqtt_enc_vbi(len(body)) + body)
        return mid

    def _wait_reply(
        self,
        sock: socket.socket,
        *,
        expect_cmd_id: Optional[int] = None,
        timeout: float = 5.0,
    ) -> Tuple[bool, Optional[Dict[str, Any]]]:
        puback = False
        reply: Optional[Dict[str, Any]] = None
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            sock.settimeout(max(0.15, deadline - time.monotonic()))
            try:
                hdr, body = _mqtt_read_packet(sock)
            except socket.timeout:
                break
            ptype = hdr >> 4
            if ptype == 4:  # PUBACK
                puback = True
                if expect_cmd_id is None:
                    break
            elif ptype == 3:  # PUBLISH
                _, raw = _mqtt5_decode_publish(hdr, body)
                try:
                    msg = json.loads(raw.decode("utf-8", "ignore"))
                except Exception:
                    continue
                if isinstance(msg, dict):
                    cid = msg.get("commandId")
                    if expect_cmd_id is None or cid == expect_cmd_id:
                        reply = msg
                        break
        return puback, reply

    def _close(self, sock: socket.socket) -> None:
        try:
            sock.sendall(b"\xe0\x00")
        except Exception:
            pass
        try:
            sock.close()
        except Exception:
            pass

    def execute_sequence(
        self,
        gateway_mac: str,
        device_mac: str,
        commands: List[Tuple[Dict[str, Any], Optional[int], float]],
    ) -> List[Dict[str, Any]]:
        gw = _normalize_mac(gateway_mac).lower()
        dev = _normalize_mac(device_mac).upper()
        if not gw or not dev:
            raise ValueError("未配置蓝牙网关 MAC 或饮水机 MAC")
        pub_topic = f"v1/{gw}/S"
        sub_topics = [f"v1/{gw}/G", f"v1/{gw}/D/{dev}"]
        sock = self._connect(timeout=6.0)
        results: List[Dict[str, Any]] = []
        try:
            self._subscribe(sock, sub_topics)
            for payload, expect_cid, wait_sec in commands:
                self._publish_qos1(sock, pub_topic, payload)
                puback, reply = self._wait_reply(sock, expect_cmd_id=expect_cid, timeout=wait_sec)
                results.append({"puback": puback, "reply": reply})
        finally:
            self._close(sock)
        return results


def _resolve_petgravity_macs(cfg_pg: Dict[str, Any]) -> Tuple[str, str]:
    gw = _normalize_mac(cfg_pg.get("gateway_mac") or "").lower()
    dev = _normalize_mac(cfg_pg.get("fountain_mac") or "").upper()
    if gw and dev:
        return gw, dev
    # Auto-discover from cloud screen if missing
    if cfg_pg.get("token"):
        try:
            ov = PetGravityClient(dict(cfg_pg)).fetch_overview()
            gw = gw or _normalize_mac((ov.get("gateway") or {}).get("mac") or "").lower()
            dev = dev or _normalize_mac((ov.get("fountain") or {}).get("mac") or "").upper()
        except Exception:
            pass
    if not gw or not dev:
        raise ValueError("未检测到蓝牙网关或饮水机 MAC，请先在账号设置中完善设备信息")
    return gw, dev


def trigger_petgravity_water_out(
    mode: str = "pour",
    volume: Optional[int] = None,
) -> Dict[str, Any]:
    """Trigger remote water tipping/dispensing on PetGravity 2S via MQTT 5.0 gateway."""
    global _pg_last_water_out_ts
    mode_norm = str(mode or "pour").strip().lower()
    if mode_norm not in ("pour", "tip_only"):
        raise ValueError("不支持的出水模式")

    with _pg_water_out_lock:
        now = time.monotonic()
        elapsed = now - _pg_last_water_out_ts
        if _pg_last_water_out_ts > 0 and elapsed < _PG_WATER_OUT_COOLDOWN_SEC:
            wait_s = int(_PG_WATER_OUT_COOLDOWN_SEC - elapsed) + 1
            raise RuntimeError(f"饮水机正在执行中，请 {wait_s} 秒后再试")
        _pg_last_water_out_ts = now

    cfg = load_pet_config()
    pg = cfg["petgravity"]
    gw, dev = _resolve_petgravity_macs(pg)

    # Optionally update remote dispense volume before pouring
    vol_clean: Optional[int] = None
    if volume is not None and mode_norm == "pour":
        vol_clean = max(60, min(200, int(volume)))
        if pg.get("token"):
            try:
                update_petgravity_setting({"patch": {"remoteDischarge": {"volume": vol_clean}}}, push_mqtt=False)
            except Exception:
                pass

    mqtt = PetGravityMqttClient()
    # Step 1: Check child online status via gateway (commandId=1)
    probe = mqtt.execute_sequence(
        gw,
        dev,
        [({"commandId": 1, "gatewayMac": gw, "requestId": "123123"}, 1, 3.0)],
    )
    probe_reply = probe[0].get("reply") if probe else None
    child_online = True
    if isinstance(probe_reply, dict) and isinstance(probe_reply.get("data"), list):
        for item in probe_reply["data"]:
            if isinstance(item, dict) and _normalize_mac(item.get("mac") or "").upper() == dev:
                child_online = bool(item.get("online")) and item.get("onlineState", 1) != 0
                break

    seq: List[Tuple[Dict[str, Any], Optional[int], float]] = []
    if not child_online:
        # Ask gateway to establish BLE link to fountain first (commandId=2)
        seq.append((
            {"commandId": 2, "gatewayMac": gw, "deviceMac": dev, "requestId": "123123"},
            2,
            4.0,
        ))
    if vol_clean is not None:
        seq.append((
            {
                "commandId": 101,
                "gatewayMac": gw,
                "deviceMac": dev,
                "requestId": "123123",
                "data": {"remoteDischarge": {"volume": vol_clean}},
            },
            101,
            2.5,
        ))

    cmd102: Dict[str, Any] = {
        "commandId": 102,
        "gatewayMac": gw,
        "deviceMac": dev,
        "requestId": "123123",
    }
    if mode_norm == "tip_only":
        cmd102["data"] = {"type": 5}
    seq.append((cmd102, 102, 5.0))

    res_list = mqtt.execute_sequence(gw, dev, seq)
    final_res = res_list[-1] if res_list else {}
    reply = final_res.get("reply")
    if isinstance(reply, dict):
        code = reply.get("code")
        if code is not None and int(code) != 200:
            raise RuntimeError(str(reply.get("message") or f"饮水机返回异常 (code={code})"))
    elif not final_res.get("puback"):
        raise RuntimeError("未收到网关回执，请检查蓝牙网关是否在线")

    invalidate_overview_cache()
    return {
        "ok": True,
        "mode": mode_norm,
        "volume": vol_clean,
        "reply": reply,
        "overview": get_pets_overview(force=True),
    }


def update_petgravity_setting(payload: Dict[str, Any], *, push_mqtt: bool = True) -> Dict[str, Any]:
    cfg = load_pet_config()
    pg = cfg["petgravity"]
    client = PetGravityClient(dict(pg))
    mac = _normalize_mac(payload.get("deviceMac") or pg.get("fountain_mac") or "")
    if not mac:
        raise ValueError("未配置饮水机 MAC")
    patch = payload.get("patch") if isinstance(payload.get("patch"), dict) else {
        k: v for k, v in (payload or {}).items() if k != "deviceMac"
    }
    # Fetch latest settings first so we safely deep-merge without wiping unrelated fields
    current: Dict[str, Any] = {}
    try:
        st_rsp = client.request("/device/water/getSetting", method="GET", query={"deviceMac": mac})
        if st_rsp.get("code") == 200 and isinstance(st_rsp.get("data"), dict):
            inner = st_rsp["data"].get("data")
            if isinstance(inner, dict):
                current = inner
    except Exception:
        pass
    merged = _deep_merge(current, patch) if current else patch
    body = {"deviceMac": mac, "data": merged}
    rsp = client.save_setting(body)

    # Also push setting patch directly to gateway over MQTT (commandId=101) for instant hardware response
    if push_mqtt and patch:
        try:
            gw, dev = _resolve_petgravity_macs(pg)
            mqtt_data: Dict[str, Any] = {}
            for k in patch.keys():
                if k in merged:
                    mqtt_data[k] = merged[k]
            if mqtt_data:
                PetGravityMqttClient().execute_sequence(
                    gw,
                    dev,
                    [(
                        {
                            "commandId": 101,
                            "gatewayMac": gw,
                            "deviceMac": dev,
                            "requestId": "123123",
                            "data": mqtt_data,
                        },
                        101,
                        2.5,
                    )],
                )
        except Exception:
            pass

    invalidate_overview_cache()
    return {"ok": True, "result": rsp, "overview": get_pets_overview(force=True)}


def disconnect_petgravity() -> Dict[str, Any]:
    cfg = load_pet_config()
    cfg["petgravity"]["phone"] = ""
    cfg["petgravity"]["token"] = ""
    cfg["petgravity"]["updated_at"] = int(time.time())
    save_pet_config(cfg)
    return get_pets_overview(force=True)
