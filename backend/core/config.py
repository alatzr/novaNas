"""Central configuration, paths, constants, and RootCtl client for NovaNAS."""

import hashlib
import json
import os
import sys
import threading
import urllib.error
import urllib.request

# Resolve project root (<repo>/novanas/)
BASE_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

DATA_DIR = os.path.realpath(os.environ.get("NOVANAS_DATA_DIR", BASE_DIR))

HOST = os.environ.get("NOVANAS_HOST", "0.0.0.0")
PORT = int(os.environ.get("NOVANAS_PORT", "8888"))
_DEFAULT_ROOT = "/sdcard/NAS" if os.path.isdir("/sdcard") else os.path.expanduser("~/NovaNAS_Data")
NAS_ROOT = os.path.realpath(os.environ.get("NOVANAS_ROOT", _DEFAULT_ROOT))

STATIC_DIR = os.path.join(BASE_DIR, "static")
CONFIG_PATH = os.path.join(DATA_DIR, "config.json")
THUMB_DIR = os.path.join(DATA_DIR, "thumbs")
COMIC_PROGRESS_PATH = os.path.join(DATA_DIR, "comic_progress.json")
COMIC_FAVS_PATH = os.path.join(DATA_DIR, "comic_favs.json")
COMIC_SOURCES_PATH = os.path.join(DATA_DIR, "comic_sources.json")
PICA_CONFIG_PATH = os.path.join(DATA_DIR, "pica_config.json")
NOTES_PATH = os.path.join(DATA_DIR, "notes.json")
AI_CONFIG_PATH = os.path.join(DATA_DIR, "ai_config.json")
AI_HISTORY_PATH = os.path.join(DATA_DIR, "ai_history.json")
CLIPBOARD_DIR = os.path.join(DATA_DIR, "clipboard_tmp")
CLIPBOARD_TTL = 86400  # 24 hours
CLIPBOARD_MAX_BYTES = 50 * 1024 * 1024  # 50 MB
IPTV_CONFIG_PATH = os.path.join(DATA_DIR, "iptv_config.json")
IPTV_FAVS_PATH = os.path.join(DATA_DIR, "iptv_favs.json")
VENERA_SOURCES_DIR = os.path.join(BASE_DIR, "venera_sources")
VENERA_RUNNER = os.path.join(BASE_DIR, "venera_runner.mjs")
COMICS_ROOT = os.path.join(NAS_ROOT, "Comics")
HOME_DIR = os.path.expanduser("~")
DEFAULT_PASSWORD = os.environ.get("NOVANAS_INIT_PASS", "novanas123")

TEXT_EXTS = {
    ".txt", ".md", ".json", ".log", ".srt", ".ass", ".vtt", ".yml", ".yaml",
    ".ini", ".conf", ".cfg", ".sh", ".py", ".js", ".mjs", ".css", ".html",
    ".xml", ".csv",
}
COMIC_ARCHIVE_EXTS = {".cbz", ".zip"}
MANGADEX_API = "https://api.mangadex.org"
PICA_API_BASE = "https://picaapi.picacomic.com/"
PICA_SECRET_KEY = r"~d}$Q7$eIni=V)9\RK/P.RM4;9[7|@/CA}b~OW!3?EV`:<>M7pddUBL5n|0/*Cn"
PICA_API_KEY = "C69BAF41DA5ABD1FFEDC6D2FEA56B"
PICA_NONCE = "b1ab87b4800d4d4590a11701b8551afa"

VIDEO_EXTS = {".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v", ".ts", ".flv"}
SUBTITLE_EXTS = {".srt", ".vtt", ".ass", ".ssa"}
SUBTITLE_DIR_NAMES = {"subs", "subtitles", "sub", "subtitle", "字幕"}
SUBTITLE_MAX_BYTES = 10 * 1024 * 1024
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"}
AUDIO_EXTS = {".mp3", ".flac", ".wav", ".aac", ".ogg", ".m4a"}

try:
    from PIL import Image, ImageOps
    HAS_PIL = True
except Exception:
    Image = None
    ImageOps = None
    HAS_PIL = False

_thumb_sem = threading.Semaphore(3)

ROOTCTL_URL = "http://127.0.0.1:9880"
ROOTCTL_TOKEN_PATH = os.path.join(DATA_DIR, "rootctl_token.txt")


def _rootctl_req(path: str, payload: dict = None) -> dict:
    tok = ""
    if os.path.isfile(ROOTCTL_TOKEN_PATH):
        with open(ROOTCTL_TOKEN_PATH, "r", encoding="utf-8") as f:
            tok = f.read().strip()
    if not tok:
        raise RuntimeError("未检测到 Root 硬件控制守护进程令牌")
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"X-Root-Token": tok}
    if data is not None:
        headers["Content-Type"] = "application/json"
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    req = urllib.request.Request(
        f"{ROOTCTL_URL}{path}",
        data=data,
        headers=headers,
        method="POST" if data is not None else "GET",
    )
    try:
        with opener.open(req, timeout=8) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            err = json.loads(e.read().decode("utf-8"))
            raise RuntimeError(err.get("error") or f"HTTP {e.code}")
        except Exception:
            raise RuntimeError(f"Root 服务返回 HTTP {e.code}")
    except Exception as e:
        raise RuntimeError(f"无法连接本机 Root 守护: {e}")


def hash_password(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), bytes.fromhex(salt), 100000
    ).hex()


def save_config(cfg):
    os.makedirs(os.path.dirname(CONFIG_PATH) or ".", exist_ok=True)
    tmp = CONFIG_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2)
    os.replace(tmp, CONFIG_PATH)


def load_or_init_config():
    if os.path.exists(CONFIG_PATH):
        with open(CONFIG_PATH, "r", encoding="utf-8") as f:
            return json.load(f)
    salt = os.urandom(16).hex()
    secret = os.urandom(32).hex()
    pw_hash = hash_password(DEFAULT_PASSWORD, salt)
    cfg = {
        "salt": salt,
        "secret": secret,
        "password_hash": pw_hash,
        "default_password_changed": False,
    }
    save_config(cfg)
    return cfg


CONFIG = load_or_init_config()
