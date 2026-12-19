"""Home Security Camera (家庭监控) v3 — Hardware H.264 (fMP4/MSE) + Live Audio + Power Guard.

Built specifically for silky-smooth 24 FPS remote monitoring over a 3 Mbps JD Cloud relay:
- Video: Kirin 960 hardware VPU ``NovaH264Daemon`` (``OMX.hisi.video.encoder.avc``) -> pure-Python
  1-frame-per-fragment fMP4 muxer (``GET /api/camera/stream/fmp4``) for native browser MSE ``<video>``:
    * ``smooth`` (640x480 @ 24 FPS · 450 kbps ≈ 55 KB/s — <15% of 3 Mbps WAN!)
    * ``hd``     (1280x720 @ 24 FPS · 950 kbps ≈ 115 KB/s — <32% of 3 Mbps WAN!)
    * ``ultra``  (1280x720 @ 25 FPS · 1500 kbps ≈ 185 KB/s — crisp detail!)
- Zero-CPU MP4 Recording: remuxes hardware H.264 directly (``ffmpeg -c:v copy``).
- On-Demand Live Audio Listen (16 kHz G.711 u-law, 16 KB/s) + Two-Way Mic Talkback & TTS Broadcast.
- Smart Power Guard: 4s idle camera auto-off, 2s idle mic auto-off, live battery/temp telemetry.
"""

from __future__ import annotations

import asyncio
import collections
import io
import json
import os
import re
import secrets
import select
import shutil
import struct
import subprocess
import tempfile
import threading
import time
from typing import Any, Deque, Dict, Iterator, List, Optional, Tuple

from ..atomic_io import save_json_file
from ..core.config import DATA_DIR, NAS_ROOT
from . import fmp4_muxer

try:
    from PIL import Image, ImageChops, ImageDraw
except Exception:  # pragma: no cover - optional on minimal hosts
    Image = None
    ImageChops = None
    ImageDraw = None

CAMERA_DIR_NAME = "Camera"
_CONFIG_PATH = os.path.join(DATA_DIR, "camera_config.json")
_EVENTS_PATH = os.path.join(DATA_DIR, "camera_events.json")
_NATIVE_DEX_PATH = os.path.join(os.path.dirname(os.path.dirname(__file__)), "native", "nova_cam.dex")
_STAGE_DEX_PATH = "/data/local/tmp/nova_cam.dex"

# Hardware H.264 presets calibrated for Camera2 Surface -> Kirin 960 VPU (3 Mbps JD Cloud + LAN)
QUALITY_PRESETS: Dict[str, Dict[str, int]] = {
    "smooth": {"width": 640, "height": 480, "fps": 24, "bitrate": 420000},
    "hd": {"width": 1280, "height": 720, "fps": 24, "bitrate": 900000},
    "ultra": {"width": 1280, "height": 720, "fps": 30, "bitrate": 1500000},
}

DEFAULT_CAMERA_CONFIG: Dict[str, Any] = {
    "preset": "smooth",           # smooth | hd | ultra
    "camera_id": "0",             # "0" rear | "1" front
    "rotation": 90,               # 0 | 90 | 180 | 270
    "mic_gain": 220,              # 100..450 (% mic sensitivity)
    "speaker_volume": 10,         # 0..15 Android STREAM_MUSIC
    "auto_sleep_min": 10,         # 0 (never) | 5 | 10 | 30 min unattended auto-sleep
    "eco_mode": False,            # Halve bitrate & cap to 15 FPS when enabled
    "watermark": True,            # Burn timestamp onto saved snapshots & alerts
    "motion_enabled": False,      # Optional 24/7 armed motion detection
    "motion_sensitivity": 60,     # 15..90
    "motion_cooldown_sec": 10,    # Min seconds between saved alerts
    "max_storage_mb": 1024,       # Auto-prune above quota
}

_VIEWER_IDLE_GRACE = 4.0
_AUDIO_IDLE_GRACE = 2.0
_TALK_IDLE_GRACE = 8.0
_THERMAL_THROTTLE_C = 43.0

_lock = threading.RLock()
_h264_cond = threading.Condition(_lock)
_snap_cond = threading.Condition(_lock)

_cfg_cache: Optional[Dict[str, Any]] = None
_events_cache: Optional[List[Dict[str, Any]]] = None

# Live Hardware H.264 hub state
_h264_epoch: int = 0
_h264_sps: bytes = b""
_h264_pps: bytes = b""
_h264_csd_annexb: bytes = b""
_h264_codec: str = "avc1.42E01F"
_h264_init_seg: bytes = b""
_h264_dims: Tuple[int, int] = (0, 0)
_h264_seq: int = 0
# Each entry: (seq, pts_ms, is_idr, avcc_sample)
_h264_ring: Deque[Tuple[int, int, bool, bytes]] = collections.deque(maxlen=75)
_h264_last_ts: float = 0.0
_latest_idr_annexb: bytes = b""
_fps_ema: float = 0.0
_kbps_ema: float = 0.0

# On-demand JPEG snapshot cache (produced only on SNAP command or armed motion check)
_latest_snap: bytes = b""
_latest_snap_seq: int = 0

_last_error: str = ""
_torch_on: bool = False
_viewers: int = 0
_last_viewer_ts: float = 0.0
_manual_running: bool = False
_thermal_throttled: bool = False

# Video worker thread & subprocess
_worker_thread: Optional[threading.Thread] = None
_worker_stop = threading.Event()
_worker_generation: int = 0
_native_proc: Optional[subprocess.Popen] = None

# Live audio listen hub (on-demand NovaAudioDaemon capture, 20ms / 320B u-law chunks)
_audio_lock = threading.RLock()
_audio_cond = threading.Condition(_audio_lock)
_audio_listeners: int = 0
_audio_last_listener_ts: float = 0.0
_audio_seq: int = 0
_audio_ring: Deque[Tuple[int, bytes]] = collections.deque(maxlen=60)
_audio_thread: Optional[threading.Thread] = None
_audio_proc: Optional[subprocess.Popen] = None
_audio_error: str = ""

# Talkback speaker state (on-demand NovaAudioDaemon play_ulaw / play with bounded non-blocking queue)
_talk_lock = threading.Lock()
_talk_cond = threading.Condition(_talk_lock)
_talk_proc: Optional[subprocess.Popen] = None
_talk_proc_mode: str = "ulaw"
_talk_last_ts: float = 0.0
_talk_active: bool = False
_talk_queue: Deque[bytes] = collections.deque()
_talk_queued_bytes: int = 0
_talk_writer_thread: Optional[threading.Thread] = None
_TALK_MAX_QUEUE_BYTES = 5760   # 360ms cap @ 16 kHz u-law (prevents latency snowballing!)
_TALK_TRIM_TO_BYTES = 2560     # Trim to freshest 160ms on network burst

# Battery telemetry cache
_batt_cache: Dict[str, Any] = {}
_batt_cache_ts: float = 0.0

# Motion detection state (1 Hz on-demand snapshot diff when armed)
_prev_gray = None
_last_motion_score: float = 0.0
_last_motion_ts: float = 0.0

# Zero-CPU H.264 Recording state (ffmpeg -c:v copy)
_rec_proc: Optional[subprocess.Popen] = None
_rec_file: str = ""
_rec_started_ts: float = 0.0
_rec_frames: int = 0
_rec_got_idr: bool = False
_rec_lock = threading.Lock()


def _has_native_daemon() -> bool:
    return (
        os.path.isfile(_NATIVE_DEX_PATH)
        and os.path.isfile("/system/bin/app_process64")
        and bool(shutil.which("su"))
    )


def _camera_root() -> str:
    root = os.path.join(NAS_ROOT, CAMERA_DIR_NAME)
    for sub in ("snapshots", "alerts", "recordings"):
        os.makedirs(os.path.join(root, sub), exist_ok=True)
    return root


def _subdir(kind: str) -> str:
    if kind not in ("snapshots", "alerts", "recordings"):
        raise ValueError("无效的监控媒体分类")
    p = os.path.join(_camera_root(), kind)
    os.makedirs(p, exist_ok=True)
    return p


def _clamp_config(raw: Dict[str, Any]) -> Dict[str, Any]:
    cfg = dict(DEFAULT_CAMERA_CONFIG)
    if isinstance(raw, dict):
        for k in DEFAULT_CAMERA_CONFIG:
            if k in raw:
                cfg[k] = raw[k]
    # Migrate legacy preset names cleanly
    if cfg["preset"] in ("wan", "balanced"):
        cfg["preset"] = "smooth"
    if cfg["preset"] not in QUALITY_PRESETS:
        cfg["preset"] = "smooth"
    cfg["camera_id"] = "1" if str(cfg.get("camera_id") or "0") == "1" else "0"
    try:
        rot = int(cfg.get("rotation") or 0)
    except (TypeError, ValueError):
        rot = 90
    cfg["rotation"] = rot if rot in (0, 90, 180, 270) else 90
    try:
        cfg["mic_gain"] = max(100, min(450, int(cfg.get("mic_gain") or 220)))
    except (TypeError, ValueError):
        cfg["mic_gain"] = 220
    try:
        cfg["speaker_volume"] = max(0, min(15, int(cfg.get("speaker_volume") if cfg.get("speaker_volume") is not None else 10)))
    except (TypeError, ValueError):
        cfg["speaker_volume"] = 10
    try:
        asm = int(cfg.get("auto_sleep_min") if cfg.get("auto_sleep_min") is not None else 10)
    except (TypeError, ValueError):
        asm = 10
    cfg["auto_sleep_min"] = asm if asm in (0, 5, 10, 30) else 10
    cfg["eco_mode"] = bool(cfg.get("eco_mode"))
    cfg["watermark"] = bool(cfg.get("watermark", True))
    cfg["motion_enabled"] = bool(cfg.get("motion_enabled"))
    try:
        cfg["motion_sensitivity"] = max(15, min(90, int(cfg.get("motion_sensitivity") or 60)))
    except (TypeError, ValueError):
        cfg["motion_sensitivity"] = 60
    try:
        cfg["motion_cooldown_sec"] = max(3, min(120, int(cfg.get("motion_cooldown_sec") or 10)))
    except (TypeError, ValueError):
        cfg["motion_cooldown_sec"] = 10
    try:
        cfg["max_storage_mb"] = max(128, min(16384, int(cfg.get("max_storage_mb") or 1024)))
    except (TypeError, ValueError):
        cfg["max_storage_mb"] = 1024
    return cfg


def _load_config() -> Dict[str, Any]:
    global _cfg_cache
    with _lock:
        if _cfg_cache is not None:
            return dict(_cfg_cache)
        raw: Dict[str, Any] = {}
        try:
            with open(_CONFIG_PATH, "r", encoding="utf-8") as fh:
                data = json.load(fh)
                if isinstance(data, dict):
                    raw = data
        except (OSError, ValueError):
            pass
        cfg = _clamp_config(raw)
        _cfg_cache = cfg
        return dict(cfg)


def _reap_proc(proc: Optional[subprocess.Popen], wait_sec: float = 1.5) -> None:
    if proc is None:
        return
    try:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=wait_sec)
            except Exception:
                proc.kill()
                try:
                    proc.wait(timeout=1.0)
                except Exception:
                    pass
    except Exception:
        pass
    for pipe in (proc.stdin, proc.stdout, proc.stderr):
        if pipe is not None:
            try:
                pipe.close()
            except Exception:
                pass


def _save_config(cfg: Dict[str, Any]) -> Dict[str, Any]:
    global _cfg_cache
    clean = _clamp_config(cfg)
    with _lock:
        _cfg_cache = clean
        try:
            save_json_file(_CONFIG_PATH, clean)
        except OSError:
            pass
    return dict(clean)


def _load_events() -> List[Dict[str, Any]]:
    global _events_cache
    with _lock:
        if _events_cache is not None:
            return list(_events_cache)
        rows: List[Dict[str, Any]] = []
        try:
            with open(_EVENTS_PATH, "r", encoding="utf-8") as fh:
                data = json.load(fh)
                if isinstance(data, list):
                    rows = data[:120]
        except (OSError, ValueError):
            pass
        _events_cache = rows
        return list(rows)


def _append_event(ev: Dict[str, Any]) -> None:
    global _events_cache
    with _lock:
        rows = _load_events()
        rows.insert(0, ev)
        rows = rows[:120]
        _events_cache = rows
        try:
            save_json_file(_EVENTS_PATH, rows)
        except OSError:
            pass


def _read_battery_telemetry() -> Dict[str, Any]:
    global _batt_cache, _batt_cache_ts
    now = time.monotonic()
    if _batt_cache and (now - _batt_cache_ts) < 2.5:
        return dict(_batt_cache)

    info: Dict[str, Any] = {
        "available": False,
        "level": None,
        "temp_c": None,
        "status": "",
        "charging": False,
        "current_ma": None,
    }
    base = None
    for cand in ("/sys/class/power_supply/Battery", "/sys/class/power_supply/battery"):
        if os.path.isdir(cand):
            base = cand
            break
    if base:
        def _read_sys(name: str) -> str:
            p = os.path.join(base, name)
            try:
                with open(p, "r", encoding="utf-8", errors="ignore") as fh:
                    return fh.read().strip()
            except OSError:
                return ""

        cap_s = _read_sys("capacity")
        temp_s = _read_sys("temp")
        stat_s = _read_sys("status")
        cur_s = _read_sys("current_now")

        if not cap_s and shutil.which("su"):
            try:
                cp = subprocess.run(
                    [
                        "su", "-c",
                        f"echo \"$(cat {base}/capacity 2>/dev/null)|$(cat {base}/temp 2>/dev/null)|$(cat {base}/status 2>/dev/null)|$(cat {base}/current_now 2>/dev/null)\"",
                    ],
                    capture_output=True, text=True, timeout=1.5,
                )
                parts = (cp.stdout or "").strip().split("|")
                if len(parts) == 4:
                    cap_s, temp_s, stat_s, cur_s = parts
            except Exception:
                pass

        if cap_s:
            try:
                info["level"] = max(0, min(100, int(cap_s)))
                info["available"] = True
            except ValueError:
                pass
        if temp_s:
            try:
                t_val = float(temp_s)
                info["temp_c"] = round(t_val / 10.0 if abs(t_val) > 100 else t_val, 1)
                info["available"] = True
            except ValueError:
                pass
        if stat_s:
            info["status"] = stat_s
            info["charging"] = stat_s.lower() in ("charging", "full")
        if cur_s:
            try:
                c_val = int(cur_s)
                if abs(c_val) > 20000:
                    c_val = int(c_val / 1000)
                info["current_ma"] = c_val
            except ValueError:
                pass

    _batt_cache = info
    _batt_cache_ts = now
    return dict(info)


def _get_effective_profile(cfg: Dict[str, Any], batt: Optional[Dict[str, Any]] = None) -> Tuple[int, int, int, int]:
    """Return (width, height, fps, bitrate_bps) respecting preset, eco_mode, and thermal guard."""
    global _thermal_throttled
    pr = QUALITY_PRESETS.get(cfg.get("preset") or "smooth") or QUALITY_PRESETS["smooth"]
    w, h, fps, bps = int(pr["width"]), int(pr["height"]), int(pr["fps"]), int(pr["bitrate"])
    if cfg.get("eco_mode"):
        fps = min(fps, 15)
        bps = min(bps, 320000)
    b = batt if batt is not None else _read_battery_telemetry()
    temp_c = b.get("temp_c")
    level = b.get("level")
    charging = bool(b.get("charging"))
    if (temp_c is not None and temp_c >= _THERMAL_THROTTLE_C) or (level is not None and level <= 15 and not charging):
        _thermal_throttled = True
        fps = min(fps, 15)
        bps = min(bps, 280000)
    else:
        _thermal_throttled = False
    return w, h, fps, bps


def _burn_watermark(jpeg_bytes: bytes, label_prefix: str = "NovaNAS") -> bytes:
    if Image is None or ImageDraw is None or not jpeg_bytes:
        return jpeg_bytes
    try:
        im = Image.open(io.BytesIO(jpeg_bytes))
        im.load()
        if im.mode != "RGB":
            im = im.convert("RGB")
        draw = ImageDraw.Draw(im)
        stamp = f"{label_prefix}  {time.strftime('%Y-%m-%d %H:%M:%S')}"
        pad_x, pad_y = 10, 8
        tw = len(stamp) * 7 + 16
        draw.rectangle([pad_x - 4, pad_y - 3, pad_x + tw, pad_y + 17], fill=(10, 12, 18))
        draw.text((pad_x + 2, pad_y), stamp, fill=(240, 224, 192))
        out = io.BytesIO()
        im.save(out, format="JPEG", quality=84, optimize=False)
        return out.getvalue()
    except Exception:
        return jpeg_bytes


def _check_motion_on_snap(jpeg_bytes: bytes, cfg: Dict[str, Any]) -> None:
    global _prev_gray, _last_motion_score, _last_motion_ts
    if not cfg.get("motion_enabled") or Image is None or ImageChops is None:
        return
    try:
        im = Image.open(io.BytesIO(jpeg_bytes))
        im.draft("L", (160, 120))
        small = im.convert("L").resize((96, 72))
        if _prev_gray is not None and _prev_gray.size == small.size:
            diff = ImageChops.difference(_prev_gray, small)
            hist = diff.histogram()
            changed = sum(hist[26:])
            score = round((changed / float(96 * 72)) * 100.0, 2)
            _last_motion_score = score
            sens = int(cfg.get("motion_sensitivity") or 60)
            threshold = max(0.35, (100 - sens) * 0.14)
            cooldown = int(cfg.get("motion_cooldown_sec") or 10)
            now = time.time()
            if score >= threshold and (now - _last_motion_ts) >= cooldown:
                _last_motion_ts = now
                _save_motion_alert(jpeg_bytes, score, cfg)
        _prev_gray = small
    except Exception:
        pass


def _save_motion_alert(jpeg_bytes: bytes, score: float, cfg: Dict[str, Any]) -> None:
    ts_str = time.strftime("%Y%m%d_%H%M%S")
    fname = f"alert_{ts_str}_{secrets.token_hex(2)}.jpg"
    out_path = os.path.join(_subdir("alerts"), fname)
    final_jpg = _burn_watermark(jpeg_bytes, "NovaNAS ALERT") if cfg.get("watermark", True) else jpeg_bytes
    try:
        with open(out_path, "wb") as fh:
            fh.write(final_jpg)
        _append_event({
            "id": secrets.token_hex(6),
            "type": "motion",
            "score": score,
            "file": fname,
            "kind": "alerts",
            "ts": int(time.time()),
            "time_str": time.strftime("%Y-%m-%d %H:%M:%S"),
            "size": len(final_jpg),
        })
        _invalidate_storage_cache()
        _prune_storage_if_needed(cfg)
    except OSError:
        pass


def _write_recording_nal(annexb: bytes, is_idr: bool) -> None:
    global _rec_frames, _rec_got_idr
    with _rec_lock:
        proc = _rec_proc
        if proc is None or proc.poll() is not None or proc.stdin is None:
            return
        if not _rec_got_idr:
            if not is_idr:
                return
            _rec_got_idr = True
            if _h264_csd_annexb:
                try:
                    proc.stdin.write(_h264_csd_annexb)
                except (BrokenPipeError, OSError):
                    return
        try:
            proc.stdin.write(annexb)
            proc.stdin.flush()
            _rec_frames += 1
        except (BrokenPipeError, OSError):
            pass


def _publish_h264_unit(annexb: bytes, flag_byte: int, pts_ms: int, dims: Tuple[int, int]) -> None:
    global _h264_sps, _h264_pps, _h264_csd_annexb, _h264_codec, _h264_init_seg
    global _h264_dims, _h264_seq, _h264_last_ts, _latest_idr_annexb, _fps_ema, _kbps_ema, _last_error

    # Extract SPS/PPS whenever CSD or IDR carries them
    if flag_byte in (1, 2) or not _h264_init_seg:
        sps, pps = fmp4_muxer.extract_sps_pps(annexb)
        if sps and pps:
            with _h264_cond:
                changed = (sps != _h264_sps or pps != _h264_pps or dims != _h264_dims)
                _h264_sps = sps
                _h264_pps = pps
                _h264_csd_annexb = b"\x00\x00\x00\x01" + sps + b"\x00\x00\x00\x01" + pps
                _h264_codec = fmp4_muxer.codec_string_from_sps(sps)
                _h264_dims = dims
                if changed or not _h264_init_seg:
                    _h264_init_seg = fmp4_muxer.build_init_segment(sps, pps, dims[0], dims[1])
                _h264_cond.notify_all()
        if flag_byte == 1:
            return

    avcc_sample, nal_idr = fmp4_muxer.annexb_to_avcc_sample(annexb)
    if not avcc_sample:
        return
    is_idr = (flag_byte == 2) or nal_idr
    now = time.monotonic()

    with _h264_cond:
        if _h264_last_ts > 0:
            dt = max(0.008, now - _h264_last_ts)
            inst_fps = min(60.0, 1.0 / dt)
            inst_kbps = (len(avcc_sample) / 1024.0) / dt
            _fps_ema = inst_fps if _fps_ema <= 0 else (_fps_ema * 0.78 + inst_fps * 0.22)
            _kbps_ema = inst_kbps if _kbps_ema <= 0 else (_kbps_ema * 0.78 + inst_kbps * 0.22)
        _h264_last_ts = now
        _h264_seq += 1
        if is_idr:
            _latest_idr_annexb = annexb
        _h264_ring.append((_h264_seq, pts_ms, is_idr, avcc_sample))
        _last_error = ""
        _h264_cond.notify_all()

    _write_recording_nal(annexb, is_idr)


def _should_worker_run() -> bool:
    cfg = _load_config()
    with _lock:
        if _manual_running or cfg.get("motion_enabled"):
            return True
        if _viewers > 0:
            return True
        if _rec_proc is not None and _rec_proc.poll() is None:
            return True
        if _last_viewer_ts > 0 and (time.time() - _last_viewer_ts) < _VIEWER_IDLE_GRACE:
            return True
        return False


def _send_native_cmd(cmd_line: str) -> bool:
    proc = _native_proc
    if proc is not None and proc.stdin is not None and proc.poll() is None:
        try:
            proc.stdin.write((cmd_line.strip() + "\n").encode("ascii"))
            proc.stdin.flush()
            return True
        except OSError:
            return False
    return False


def _stop_native_proc() -> None:
    global _native_proc
    proc = _native_proc
    _native_proc = None
    if proc is not None and proc.poll() is None:
        try:
            if proc.stdin:
                proc.stdin.write(b"QUIT\n")
                proc.stdin.flush()
                proc.stdin.close()
            proc.wait(timeout=2.0)
        except Exception:
            try:
                proc.terminate()
                proc.wait(timeout=1.0)
            except Exception:
                pass
            if proc.poll() is None:
                try:
                    subprocess.run(["su", "-c", "pkill -f '[N]ovaH264Daemon'"], timeout=2, capture_output=True)
                except Exception:
                    pass
                try:
                    proc.kill()
                except Exception:
                    pass


def _read_exact(stream, n: int) -> bytes:
    chunks = []
    rem = n
    while rem > 0:
        b = stream.read(rem)
        if not b:
            return b""
        chunks.append(b)
        rem -= len(b)
    return b"".join(chunks)


def _stage_dex_cmd() -> str:
    return f"cp -f '{_NATIVE_DEX_PATH}' '{_STAGE_DEX_PATH}' && chmod 644 '{_STAGE_DEX_PATH}'"


def _run_h264_daemon_loop(cfg: Dict[str, Any], gen: int) -> None:
    global _native_proc, _last_error, _h264_epoch, _h264_init_seg, _h264_sps, _h264_pps
    global _latest_snap, _latest_snap_seq

    req_w, req_h, fps, bps = _get_effective_profile(cfg)
    cam_id = "1" if str(cfg.get("camera_id") or "0") == "1" else "0"
    rot = int(cfg.get("rotation") if cfg.get("rotation") is not None else 90)
    torch_flag = 1 if (_torch_on and cam_id == "0") else 0

    with _h264_cond:
        _h264_epoch += 1
        _h264_init_seg = b""
        _h264_sps = b""
        _h264_pps = b""
        _h264_ring.clear()
        _h264_cond.notify_all()

    shell_cmd = (
        f"{_stage_dex_cmd()} && "
        f"exec env CLASSPATH='{_STAGE_DEX_PATH}' /system/bin/app_process64 /system/bin NovaH264Daemon "
        f"{cam_id} {req_w} {req_h} {fps} {bps} {rot} {torch_flag}"
    )
    try:
        proc = subprocess.Popen(
            ["su", "-c", shell_cmd],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            bufsize=0,
        )
        _native_proc = proc
        err_tail = bytearray()

        def _drain_stderr(stream, buf):
            try:
                while True:
                    chunk = stream.read(512)
                    if not chunk:
                        break
                    buf.extend(chunk)
                    if len(buf) > 4096:
                        del buf[:-4096]
            except Exception:
                pass

        err_thread = threading.Thread(target=_drain_stderr, args=(proc.stderr, err_tail), daemon=True)
        err_thread.start()
        stdout = proc.stdout
        last_motion_req = 0.0
        last_thermal_check = time.monotonic()
        last_bps = bps

        while not _worker_stop.is_set() and _worker_generation == gen and _should_worker_run():
            rlist, _, _ = select.select([stdout], [], [], 5.0)
            if not rlist:
                # Watchdog: daemon produced zero bytes for 5s -> recycle cleanly!
                break
            magic = _read_exact(stdout, 4)
            if len(magic) < 4:
                break
            if magic == b"NVAV":
                meta = _read_exact(stdout, 13)
                if len(meta) < 13:
                    break
                ln, fl, pts_ms, ow, oh = struct.unpack(">IBIHH", meta)
                if ln <= 0 or ln > 2 * 1024 * 1024:
                    break
                payload = _read_exact(stdout, ln)
                if len(payload) < ln:
                    break
                _publish_h264_unit(payload, fl, pts_ms, (ow, oh))

                now_m = time.monotonic()
                cur_cfg = _load_config()
                if cur_cfg.get("motion_enabled") and (now_m - last_motion_req) >= 2.0:
                    last_motion_req = now_m
                    threading.Thread(target=_motion_tick_from_idr, daemon=True).start()
                if (now_m - last_thermal_check) >= 10.0:
                    last_thermal_check = now_m
                    _, _, _, want_bps = _get_effective_profile(cur_cfg)
                    if want_bps != last_bps:
                        last_bps = want_bps
                        _send_native_cmd(f"BITRATE {want_bps}")
            else:
                continue

        err = ""
        try:
            err_thread.join(timeout=0.3)
            err = bytes(err_tail).decode("utf-8", errors="ignore").strip()
        except Exception:
            pass
        if err and _worker_generation == gen and not _worker_stop.is_set() and _should_worker_run():
            with _lock:
                _last_error = f"硬件 H.264 引擎重启中：{err[-160:]}"
    except Exception as exc:
        with _lock:
            _last_error = f"硬件摄像头启动异常：{exc}"
    finally:
        _stop_native_proc()


def _worker_loop(gen: int) -> None:
    global _fps_ema, _kbps_ema, _last_error
    while not _worker_stop.is_set() and _worker_generation == gen:
        if not _should_worker_run():
            break
        if not _has_native_daemon():
            with _lock:
                _last_error = "未检测到原生硬件相机组件（nova_cam.dex / app_process64 / su）"
            time.sleep(3.0)
            continue
        cfg = _load_config()
        _run_h264_daemon_loop(cfg, gen)
        if not _worker_stop.is_set() and _worker_generation == gen and _should_worker_run():
            time.sleep(0.5)
    with _lock:
        if _worker_generation == gen:
            _fps_ema = 0.0
            _kbps_ema = 0.0


def ensure_worker(restart: bool = False) -> None:
    global _worker_thread, _worker_generation
    with _lock:
        if restart:
            _worker_generation += 1
            _worker_stop.set()
            _stop_native_proc()
            _worker_stop.clear()
        if _worker_thread is not None and _worker_thread.is_alive() and not restart:
            return
        _worker_stop.clear()
        _worker_generation += 1
        gen = _worker_generation
        _worker_thread = threading.Thread(target=_worker_loop, args=(gen,), name="novanas-h264-worker", daemon=True)
        _worker_thread.start()


def stop_worker() -> None:
    global _worker_generation, _manual_running, _fps_ema, _kbps_ema
    with _lock:
        _manual_running = False
        _worker_generation += 1
        _worker_stop.set()
        _fps_ema = 0.0
        _kbps_ema = 0.0
        _h264_cond.notify_all()
    _stop_native_proc()


def _schedule_idle_reap() -> None:
    def _check():
        time.sleep(_VIEWER_IDLE_GRACE + 0.3)
        if not _should_worker_run():
            _stop_native_proc()
    threading.Thread(target=_check, daemon=True).start()


# =========================================================================
# On-Demand Live Microphone Listen (NovaAudioDaemon capture -> 16 KB/s u-law)
# =========================================================================

def _stop_audio_proc() -> None:
    global _audio_proc
    proc = _audio_proc
    _audio_proc = None
    if proc is not None and proc.poll() is None:
        try:
            if proc.stdin:
                proc.stdin.write(b"QUIT\n")
                proc.stdin.flush()
                proc.stdin.close()
            proc.wait(timeout=1.5)
        except Exception:
            try:
                proc.terminate()
                proc.wait(timeout=1.0)
            except Exception:
                pass
            if proc.poll() is None:
                try:
                    subprocess.run(["su", "-c", "pkill -f '[N]ovaAudioDaemon capture'"], timeout=2, capture_output=True)
                except Exception:
                    pass
                try:
                    proc.kill()
                except Exception:
                    pass


def _should_audio_run() -> bool:
    with _audio_lock:
        if _audio_listeners > 0:
            return True
        if _audio_last_listener_ts > 0 and (time.time() - _audio_last_listener_ts) < _AUDIO_IDLE_GRACE:
            return True
        return False


def _audio_capture_loop() -> None:
    global _audio_proc, _audio_seq, _audio_error
    while _should_audio_run():
        if not _has_native_daemon():
            with _audio_lock:
                _audio_error = "当前环境不支持原生音频采集"
            break
        cfg = _load_config()
        gain = int(cfg.get("mic_gain") or 220)
        shell_cmd = (
            f"{_stage_dex_cmd()} && "
            f"exec env CLASSPATH='{_STAGE_DEX_PATH}' /system/bin/app_process64 /system/bin "
            f"NovaAudioDaemon capture 16000 {gain}"
        )
        try:
            proc = subprocess.Popen(
                ["su", "-c", shell_cmd],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                bufsize=0,
            )
            _audio_proc = proc
            stdout = proc.stdout
            with _audio_lock:
                _audio_error = ""
            while _should_audio_run():
                chunk = stdout.read(320) if stdout else b""
                if not chunk:
                    break
                with _audio_cond:
                    _audio_seq += 1
                    _audio_ring.append((_audio_seq, chunk))
                    _audio_cond.notify_all()
        except Exception as exc:
            with _audio_lock:
                _audio_error = f"麦克风采集异常：{exc}"
        finally:
            _stop_audio_proc()
        if _should_audio_run():
            time.sleep(0.5)


def _ensure_audio_worker() -> None:
    global _audio_thread
    with _audio_lock:
        if _audio_thread is not None and _audio_thread.is_alive():
            return
        _audio_thread = threading.Thread(target=_audio_capture_loop, name="novanas-audio-capture", daemon=True)
        _audio_thread.start()


def audio_ulaw_generator(stop_event: Optional[threading.Event] = None, keepalive: bool = True) -> Iterator[bytes]:
    global _audio_listeners, _audio_last_listener_ts
    with _audio_lock:
        _audio_listeners += 1
        _audio_last_listener_ts = time.time()
        last_seq = _audio_seq
    _ensure_audio_worker()
    try:
        while stop_event is None or not stop_event.is_set():
            chunks: List[bytes] = []
            with _audio_cond:
                if _audio_seq <= last_seq:
                    _audio_cond.wait(timeout=0.4 if stop_event is not None else 1.5)
                if stop_event is not None and stop_event.is_set():
                    break
                if _audio_ring:
                    # 20ms per seq: if >360ms behind, jump smoothly to freshest 60ms
                    if _audio_seq - last_seq > 18:
                        last_seq = _audio_seq - 3
                    for seq, data in _audio_ring:
                        if seq > last_seq:
                            chunks.append(data)
                            last_seq = seq
            if chunks:
                yield b"".join(chunks)
            elif keepalive and stop_event is None:
                yield b"\xff" * 64
    finally:
        with _audio_lock:
            _audio_listeners = max(0, _audio_listeners - 1)
            _audio_last_listener_ts = time.time()

        def _reap():
            time.sleep(_AUDIO_IDLE_GRACE + 0.3)
            if not _should_audio_run():
                _stop_audio_proc()
        threading.Thread(target=_reap, daemon=True).start()


# =========================================================================
# Two-Way Voice Talkback (Non-Blocking Bounded Queue + u-law) & TTS Broadcast
# =========================================================================

_ULAW_SEG_END = (0xFF, 0x1FF, 0x3FF, 0x7FF, 0xFFF, 0x1FFF, 0x3FFF, 0x7FFF)


def _pcm16_to_ulaw(pcm_bytes: bytes) -> bytes:
    """Convert 16-bit little-endian mono PCM to 8-bit G.711 u-law."""
    n = len(pcm_bytes) // 2
    if n <= 0:
        return b""
    samples = struct.unpack(f"<{n}h", pcm_bytes[: n * 2])
    out = bytearray(n)
    seg_end = _ULAW_SEG_END
    for i, s in enumerate(samples):
        if s < 0:
            s = -s
            sign = 0x80
        else:
            sign = 0
        if s > 32635:
            s = 32635
        s += 0x84
        seg = 0
        while seg < 8 and s > seg_end[seg]:
            seg += 1
        if seg >= 8:
            out[i] = (0x7F ^ sign) & 0xFF
        else:
            out[i] = (~((seg << 4) | ((s >> (seg + 3)) & 0x0F) | sign)) & 0xFF
    return bytes(out)


def _close_talk_proc_locked() -> None:
    global _talk_proc, _talk_active, _talk_queued_bytes
    proc = _talk_proc
    _talk_proc = None
    _talk_active = False
    _talk_queue.clear()
    _talk_queued_bytes = 0
    if proc is not None:
        try:
            if proc.stdin:
                proc.stdin.close()
        except OSError:
            pass
        try:
            proc.wait(timeout=1.5)
        except Exception:
            _reap_proc(proc, wait_sec=1.0)
            return
        _reap_proc(proc, wait_sec=0.5)


def _spawn_talk_proc(mode: str = "ulaw") -> subprocess.Popen:
    if not _has_native_daemon():
        raise RuntimeError("当前设备不支持原生扬声器对讲")
    java_mode = "play_ulaw" if mode == "ulaw" else "play"
    shell_cmd = (
        f"{_stage_dex_cmd()} && "
        f"exec env CLASSPATH='{_STAGE_DEX_PATH}' /system/bin/app_process64 /system/bin NovaAudioDaemon {java_mode} 16000"
    )
    return subprocess.Popen(
        ["su", "-c", shell_cmd],
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        bufsize=0,
    )


def _talk_writer_loop() -> None:
    global _talk_proc, _talk_proc_mode, _talk_active, _talk_queued_bytes, _talk_writer_thread
    try:
        while True:
            payload = b""
            with _talk_cond:
                while _talk_active and not _talk_queue:
                    remaining = _TALK_IDLE_GRACE - (time.monotonic() - _talk_last_ts)
                    if remaining <= 0:
                        _close_talk_proc_locked()
                        return
                    _talk_cond.wait(timeout=min(remaining, 1.0))
                if not _talk_active and not _talk_queue:
                    _close_talk_proc_locked()
                    return
                # Batch up to ~60ms (960B) if available to keep writes crisp
                parts: List[bytes] = []
                batch_len = 0
                while _talk_queue and batch_len < 960:
                    chunk = _talk_queue.popleft()
                    _talk_queued_bytes = max(0, _talk_queued_bytes - len(chunk))
                    parts.append(chunk)
                    batch_len += len(chunk)
                payload = b"".join(parts)
                proc = _talk_proc
                if proc is None or proc.poll() is not None or proc.stdin is None or _talk_proc_mode != "ulaw":
                    _talk_proc = None
                    try:
                        proc = _spawn_talk_proc("ulaw")
                        _talk_proc = proc
                        _talk_proc_mode = "ulaw"
                    except Exception:
                        _close_talk_proc_locked()
                        return

            if not payload:
                continue
            try:
                assert proc.stdin is not None
                proc.stdin.write(payload)
                proc.stdin.flush()
            except (BrokenPipeError, OSError):
                with _talk_lock:
                    if not _talk_active:
                        _close_talk_proc_locked()
                        return
                    old = _talk_proc
                    _talk_proc = None
                if old is not None:
                    try:
                        old.kill()
                    except Exception:
                        pass
                try:
                    new_proc = _spawn_talk_proc("ulaw")
                    with _talk_lock:
                        _talk_proc = new_proc
                        _talk_proc_mode = "ulaw"
                    assert new_proc.stdin is not None
                    new_proc.stdin.write(payload)
                    new_proc.stdin.flush()
                except Exception:
                    with _talk_lock:
                        _close_talk_proc_locked()
                    return
    finally:
        with _talk_lock:
            _talk_writer_thread = None


def _ensure_talk_writer_locked() -> None:
    global _talk_writer_thread
    if _talk_writer_thread is not None and _talk_writer_thread.is_alive():
        return
    _talk_writer_thread = threading.Thread(target=_talk_writer_loop, name="novanas-talk-writer", daemon=True)
    _talk_writer_thread.start()


def start_talk() -> Dict[str, Any]:
    """Pre-warm NovaAudioDaemon play_ulaw immediately when user activates talkback."""
    global _talk_proc, _talk_proc_mode, _talk_active, _talk_last_ts
    if not _has_native_daemon():
        raise RuntimeError("当前设备不支持原生扬声器对讲")
    need_spawn = False
    with _talk_lock:
        _talk_active = True
        _talk_last_ts = time.monotonic()
        if _talk_proc is None or _talk_proc.poll() is not None or _talk_proc_mode != "ulaw":
            need_spawn = True
        _ensure_talk_writer_locked()
    if need_spawn:
        proc = _spawn_talk_proc("ulaw")
        with _talk_lock:
            if _talk_active and (_talk_proc is None or _talk_proc.poll() is not None):
                _talk_proc = proc
                _talk_proc_mode = "ulaw"
            else:
                try:
                    if proc.stdin:
                        proc.stdin.close()
                    proc.terminate()
                except Exception:
                    pass
    return {"ok": True}


def push_talk_ulaw(ulaw_bytes: bytes) -> Dict[str, Any]:
    """Non-blocking ingestion of 16 kHz G.711 u-law voice frames into bounded speaker queue."""
    global _talk_active, _talk_last_ts, _talk_queued_bytes
    if not ulaw_bytes:
        return {"ok": True, "bytes": 0}
    if len(ulaw_bytes) > 128 * 1024:
        raise ValueError("单次语音分片过大")
    dropped = 0
    with _talk_cond:
        _talk_active = True
        _talk_last_ts = time.monotonic()
        _talk_queue.append(ulaw_bytes)
        _talk_queued_bytes += len(ulaw_bytes)
        # Hard freshness cap: drop oldest stale audio so latency never snowballs on WAN bursts
        if _talk_queued_bytes > _TALK_MAX_QUEUE_BYTES:
            while len(_talk_queue) > 1 and _talk_queued_bytes > _TALK_TRIM_TO_BYTES:
                old = _talk_queue.popleft()
                _talk_queued_bytes = max(0, _talk_queued_bytes - len(old))
                dropped += len(old)
        _ensure_talk_writer_locked()
        _talk_cond.notify()
    return {"ok": True, "bytes": len(ulaw_bytes), "dropped": dropped}


def push_talk_pcm(pcm_bytes: bytes) -> Dict[str, Any]:
    """Backward-compatible 16 kHz 16-bit mono PCM ingestion (converts to u-law & queues non-blockingly)."""
    if not pcm_bytes or len(pcm_bytes) < 2:
        return {"ok": True, "bytes": 0}
    if len(pcm_bytes) > 512 * 1024:
        raise ValueError("单次语音分片过大")
    ulaw = _pcm16_to_ulaw(pcm_bytes)
    res = push_talk_ulaw(ulaw)
    res["bytes"] = len(pcm_bytes) & ~1
    return res


def stop_talk() -> Dict[str, Any]:
    global _talk_active
    with _talk_cond:
        _talk_active = False
        _close_talk_proc_locked()
        _talk_cond.notify_all()
    return {"ok": True}


def set_speaker_volume(level: int) -> Dict[str, Any]:
    lvl = max(0, min(15, int(level)))
    cfg = _load_config()
    cfg["speaker_volume"] = lvl
    _save_config(cfg)
    if shutil.which("su"):
        try:
            subprocess.run(
                ["su", "-c", f"cmd media_session volume --stream 3 --set {lvl} 2>/dev/null || media volume --stream 3 --set {lvl} 2>/dev/null"],
                capture_output=True, timeout=2.5,
            )
        except Exception:
            pass
    return {"ok": True, "speaker_volume": lvl}


def speak_tts(text: str, voice: str = "zh-CN-XiaoxiaoNeural") -> Dict[str, Any]:
    clean = re.sub(r"\s+", " ", str(text or "")).strip()
    if not clean:
        raise ValueError("请输入要播报的语音内容")
    if len(clean) > 160:
        clean = clean[:160]
    allowed_voices = {"zh-CN-XiaoxiaoNeural", "zh-CN-YunxiNeural", "zh-CN-YunjianNeural", "zh-CN-XiaoyiNeural"}
    v = voice if voice in allowed_voices else "zh-CN-XiaoxiaoNeural"

    def _run_tts():
        tmp_mp3 = ""
        try:
            import edge_tts  # type: ignore
            ffmpeg_bin = shutil.which("ffmpeg")
            if ffmpeg_bin and _has_native_daemon():
                fd, tmp_mp3 = tempfile.mkstemp(suffix=".mp3", prefix="novacam_tts_")
                os.close(fd)
                asyncio.run(edge_tts.Communicate(clean, voice=v).save(tmp_mp3))
                cp = subprocess.run(
                    [
                        ffmpeg_bin, "-hide_banner", "-loglevel", "error",
                        "-i", tmp_mp3,
                        "-f", "s16le", "-acodec", "pcm_s16le", "-ac", "1", "-ar", "16000",
                        "pipe:1",
                    ],
                    capture_output=True, timeout=15,
                )
                if cp.returncode == 0 and len(cp.stdout) > 64:
                    stop_talk()
                    proc = _spawn_talk_proc("pcm")
                    try:
                        assert proc.stdin is not None
                        proc.stdin.write(cp.stdout)
                        proc.stdin.flush()
                        proc.stdin.close()
                        proc.wait(timeout=30)
                    except Exception:
                        try:
                            proc.kill()
                        except Exception:
                            pass
                    return
        except Exception:
            pass
        finally:
            if tmp_mp3 and os.path.exists(tmp_mp3):
                try:
                    os.remove(tmp_mp3)
                except OSError:
                    pass
        tts_bin = shutil.which("termux-tts-speak")
        if tts_bin:
            try:
                subprocess.run([tts_bin, "-l", "zh", clean], timeout=20, capture_output=True)
            except Exception:
                pass

    threading.Thread(target=_run_tts, name="novanas-cam-tts", daemon=True).start()
    return {"ok": True, "text": clean, "voice": v}


# =========================================================================
# Storage, Status, Controls & Low-Latency fMP4 Stream Generator
# =========================================================================

_storage_cache: Dict[str, Any] = {"ts": 0.0, "data": None}


def _invalidate_storage_cache() -> None:
    _storage_cache["ts"] = 0.0
    _storage_cache["data"] = None


def get_storage_summary() -> Dict[str, Any]:
    now = time.monotonic()
    cached = _storage_cache.get("data")
    if cached is not None and now < float(_storage_cache.get("ts") or 0.0):
        return {"counts": dict(cached["counts"]), "total_bytes": cached["total_bytes"]}
    counts: Dict[str, int] = {}
    total_bytes = 0
    for kind in ("snapshots", "alerts", "recordings"):
        d = _subdir(kind)
        c = 0
        try:
            with os.scandir(d) as entries:
                for entry in entries:
                    if entry.name.startswith(".") or not entry.is_file(follow_symlinks=False):
                        continue
                    try:
                        total_bytes += entry.stat(follow_symlinks=False).st_size
                        c += 1
                    except FileNotFoundError:
                        continue
        except OSError:
            pass
        counts[kind] = c
    res = {"counts": counts, "total_bytes": total_bytes}
    _storage_cache["ts"] = time.monotonic() + 10.0
    _storage_cache["data"] = res
    return {"counts": dict(counts), "total_bytes": total_bytes}


def _prune_storage_if_needed(cfg: Dict[str, Any]) -> None:
    quota = int(cfg.get("max_storage_mb") or 1024) * 1024 * 1024
    files: List[Tuple[float, int, str]] = []
    total = 0
    for kind in ("alerts", "recordings", "snapshots"):
        d = _subdir(kind)
        try:
            for fn in os.listdir(d):
                if fn.startswith("."):
                    continue
                fp = os.path.join(d, fn)
                if os.path.isfile(fp) and fp != _rec_file:
                    st = os.stat(fp)
                    total += st.st_size
                    files.append((st.st_mtime, st.st_size, fp))
        except OSError:
            pass
    if total <= quota:
        return
    files.sort(key=lambda x: x[0])
    target = int(quota * 0.85)
    for _, sz, fp in files:
        if total <= target:
            break
        try:
            os.remove(fp)
            total -= sz
        except OSError:
            pass


def get_status() -> Dict[str, Any]:
    cfg = _load_config()
    batt = _read_battery_telemetry()
    # Never hold the frame publisher lock during directory scans.
    storage = get_storage_summary()
    with _lock:
        rec_on = _rec_proc is not None and _rec_proc.poll() is None
        rec_sec = int(time.time() - _rec_started_ts) if rec_on else 0
        running = (_worker_thread is not None and _worker_thread.is_alive() and _should_worker_run())
        with _audio_lock:
            audio_on = _audio_listeners > 0
            aud_err = _audio_error
        return {
            "ok": True,
            "engine": "h264-fmp4",
            "codec": _h264_codec,
            "running": running,
            "viewers": _viewers,
            "audio_listening": audio_on,
            "audio_error": aud_err,
            "talk_active": _talk_active,
            "fps": round(_fps_ema, 1) if running else 0.0,
            "kbps": round(_kbps_ema, 1) if running else 0.0,
            "width": _h264_dims[0],
            "height": _h264_dims[1],
            "torch": _torch_on,
            "recording": rec_on,
            "recording_seconds": rec_sec,
            "recording_file": os.path.basename(_rec_file) if rec_on else "",
            "motion_score": _last_motion_score,
            "last_motion_ts": int(_last_motion_ts) if _last_motion_ts else 0,
            "last_error": _last_error,
            "battery": batt,
            "thermal_throttled": _thermal_throttled,
            "config": cfg,
            "presets": QUALITY_PRESETS,
            "capabilities": {
                "native_daemon": _has_native_daemon(),
                "h264_hw": _has_native_daemon(),
                "ffmpeg": bool(shutil.which("ffmpeg")),
                "pil": Image is not None,
            },
            "storage": storage,
        }


def update_config(patch: Dict[str, Any]) -> Dict[str, Any]:
    global _prev_gray, _last_error
    old = _load_config()
    if "speaker_volume" in patch:
        set_speaker_volume(int(patch["speaker_volume"]))
    merged = {**old, **patch}
    new_cfg = _save_config(merged)

    need_restart = (
        old.get("camera_id") != new_cfg.get("camera_id")
        or old.get("preset") != new_cfg.get("preset")
    )
    if need_restart:
        with _lock:
            _prev_gray = None
            _last_error = ""
    elif old.get("eco_mode") != new_cfg.get("eco_mode"):
        _, _, _, want_bps = _get_effective_profile(new_cfg)
        _send_native_cmd(f"BITRATE {want_bps}")

    if old.get("mic_gain") != new_cfg.get("mic_gain") and _should_audio_run():
        _stop_audio_proc()

    if new_cfg.get("motion_enabled") or _should_worker_run():
        ensure_worker(restart=need_restart)
    elif need_restart:
        stop_worker()
    return get_status()


def set_torch(on: bool) -> Dict[str, Any]:
    global _torch_on
    want = bool(on)
    if _send_native_cmd(f"TORCH {1 if want else 0}"):
        with _lock:
            _torch_on = want
        return {"ok": True, "torch": _torch_on}
    bin_path = shutil.which("termux-torch")
    if not bin_path:
        raise RuntimeError("请先开启监控画面后再控制补光灯")
    cp = subprocess.run([bin_path, "on" if want else "off"], capture_output=True, text=True, timeout=5)
    if cp.returncode != 0:
        raise RuntimeError((cp.stderr or cp.stdout or "闪光灯控制失败").strip())
    with _lock:
        _torch_on = want
    return {"ok": True, "torch": _torch_on}


def start_recording() -> Dict[str, Any]:
    """Zero-CPU hardware H.264 MP4 recording via ffmpeg -c:v copy."""
    global _rec_proc, _rec_file, _rec_started_ts, _rec_frames, _rec_got_idr
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise RuntimeError("未安装 ffmpeg，无法录制 MP4 视频")
    cfg = _load_config()
    _, _, fps, _ = _get_effective_profile(cfg)
    with _rec_lock:
        if _rec_proc is not None and _rec_proc.poll() is None:
            return {"ok": True, "recording": True, "file": os.path.basename(_rec_file)}
        fname = f"rec_{time.strftime('%Y%m%d_%H%M%S')}.mp4"
        out_path = os.path.join(_subdir("recordings"), fname)
        cmd = [
            ffmpeg_bin, "-y", "-hide_banner", "-loglevel", "error",
            "-framerate", str(fps),
            "-f", "h264", "-i", "pipe:0",
            "-c:v", "copy", "-movflags", "+faststart",
            out_path,
        ]
        _rec_proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        _rec_file = out_path
        _rec_started_ts = time.time()
        _rec_frames = 0
        _rec_got_idr = False
    ensure_worker()
    _send_native_cmd("SYNC")
    return {"ok": True, "recording": True, "file": fname}


def stop_recording() -> Dict[str, Any]:
    global _rec_proc, _rec_file, _rec_started_ts, _rec_frames, _rec_got_idr
    saved_file = ""
    with _rec_lock:
        proc = _rec_proc
        fp = _rec_file
        _rec_proc = None
        _rec_file = ""
        _rec_started_ts = 0.0
        frames = _rec_frames
        _rec_frames = 0
        _rec_got_idr = False
    if proc is not None:
        try:
            if proc.stdin:
                proc.stdin.close()
            proc.wait(timeout=8)
        except Exception:
            _reap_proc(proc, wait_sec=1.0)
        else:
            _reap_proc(proc, wait_sec=0.5)
    if fp and os.path.isfile(fp):
        if os.path.getsize(fp) < 1024 or frames < 2:
            try:
                os.remove(fp)
            except OSError:
                pass
        else:
            saved_file = os.path.basename(fp)
            _invalidate_storage_cache()
            _prune_storage_if_needed(_load_config())
    return {"ok": True, "recording": False, "file": saved_file}


def _decode_latest_idr_to_jpeg() -> bytes:
    """Decode cached H.264 SPS/PPS + latest IDR keyframe to JPEG via ffmpeg (~30ms, zero camera disruption)."""
    with _lock:
        csd = _h264_csd_annexb
        idr = _latest_idr_annexb
    if not csd or not idr:
        return b""
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        return b""
    try:
        cp = subprocess.run(
            [
                ffmpeg_bin, "-hide_banner", "-loglevel", "error",
                "-f", "h264", "-i", "pipe:0",
                "-frames:v", "1", "-f", "image2", "-vcodec", "mjpeg", "-q:v", "4",
                "pipe:1",
            ],
            input=csd + idr,
            capture_output=True,
            timeout=3.0,
        )
        jpg = cp.stdout if cp.returncode == 0 else b""
        if not jpg or jpg[:2] != b"\xff\xd8":
            return b""
        rot = int(_load_config().get("rotation") if _load_config().get("rotation") is not None else 90)
        if rot in (90, 180, 270) and Image is not None:
            im = Image.open(io.BytesIO(jpg))
            im = im.rotate(-rot, expand=True)
            out = io.BytesIO()
            im.save(out, format="JPEG", quality=84)
            return out.getvalue()
        return jpg
    except Exception:
        return b""


def _motion_tick_from_idr() -> None:
    cfg = _load_config()
    if not cfg.get("motion_enabled"):
        return
    jpg = _decode_latest_idr_to_jpeg()
    if jpg:
        _check_motion_on_snap(jpg, cfg)


def request_live_snapshot(timeout_sec: float = 2.0) -> bytes:
    """Decode the latest hardware H.264 IDR keyframe to JPEG cleanly without interrupting Camera2."""
    ensure_worker()
    deadline = time.monotonic() + timeout_sec
    while time.monotonic() < deadline:
        jpg = _decode_latest_idr_to_jpeg()
        if jpg:
            return jpg
        time.sleep(0.25)
    return b""


def save_snapshot() -> Dict[str, Any]:
    jpg = request_live_snapshot(timeout_sec=2.5)
    if not jpg:
        raise RuntimeError("当前暂无实时画面，请先开启监控画面")
    cfg = _load_config()
    final_jpg = _burn_watermark(jpg, "NovaNAS") if cfg.get("watermark", True) else jpg
    fname = f"snap_{time.strftime('%Y%m%d_%H%M%S')}.jpg"
    out_path = os.path.join(_subdir("snapshots"), fname)
    with open(out_path, "wb") as fh:
        fh.write(final_jpg)
    _invalidate_storage_cache()
    _prune_storage_if_needed(cfg)
    return {
        "ok": True,
        "file": fname,
        "url": f"/api/camera/file?kind=snapshots&name={fname}",
    }


def get_latest_snapshot_bytes() -> Tuple[bytes, str]:
    jpg = request_live_snapshot(timeout_sec=2.0)
    return jpg, _last_error


def handle_control(payload: Dict[str, Any]) -> Dict[str, Any]:
    global _manual_running
    act = str(payload.get("action") or "").strip().lower()
    if act == "start":
        with _lock:
            _manual_running = True
        ensure_worker()
        return get_status()
    if act == "stop":
        stop_recording()
        stop_worker()
        return get_status()
    if act == "torch":
        return set_torch(bool(payload.get("on")))
    if act == "snapshot":
        return save_snapshot()
    if act == "record_start":
        return start_recording()
    if act == "record_stop":
        return stop_recording()
    if act == "switch_camera":
        cfg = _load_config()
        nxt = "1" if cfg.get("camera_id") == "0" else "0"
        return update_config({"camera_id": nxt})
    if act == "rotate":
        cfg = _load_config()
        nxt = (int(cfg.get("rotation") or 0) + 90) % 360
        return update_config({"rotation": nxt})
    if act == "motion":
        en = bool(payload.get("enabled"))
        patch: Dict[str, Any] = {"motion_enabled": en}
        if "sensitivity" in payload:
            patch["motion_sensitivity"] = int(payload["sensitivity"])
        return update_config(patch)
    if act == "eco":
        return update_config({"eco_mode": bool(payload.get("enabled"))})
    if act == "speaker_volume":
        return set_speaker_volume(int(payload.get("volume", 10)))
    raise ValueError(f"不支持的控制指令：{act}")


def fmp4_stream_generator() -> Iterator[bytes]:
    """Ultra-low-latency per-frame fMP4 generator (ftyp+moov followed by moof+mdat per H.264 AU).

    - Starts immediately on the latest IDR keyframe in ring (or requests instant SYNC IDR).
    - Rebases tfdt cleanly from 0 for each viewer so browser MSE starts at t=0.0s.
    - If a slow viewer falls > 45 frames behind, jumps straight to the newest IDR keyframe
      so latency never accumulates and TCP never freezes on 3 Mbps JD Cloud.
    """
    global _viewers, _last_viewer_ts
    with _lock:
        _viewers += 1
        _last_viewer_ts = time.time()
    ensure_worker()
    _send_native_cmd("SYNC")

    try:
        # 1. Wait up to 4.5s for ftyp+moov init segment & first IDR
        deadline = time.monotonic() + 4.5
        init_seg = b""
        my_epoch = -1
        with _h264_cond:
            while not _h264_init_seg:
                rem = deadline - time.monotonic()
                if rem <= 0:
                    return
                _h264_cond.wait(timeout=min(0.4, rem))
            init_seg = _h264_init_seg
            my_epoch = _h264_epoch

        yield init_seg

        frag_seq = 0
        last_seq = 0
        started_on_idr = False
        base_pts_ms: Optional[int] = None
        last_dts_90k: int = 0
        last_end_90k: int = 0
        default_dur_90k = 3000  # 30 FPS = 90000 / 30

        while True:
            batch: List[Tuple[int, int, bool, bytes]] = []
            with _h264_cond:
                if _h264_epoch != my_epoch:
                    # Resolution / rotation / lens changed -> close cleanly so browser re-inits MSE
                    break
                if _h264_seq <= last_seq:
                    _h264_cond.wait(timeout=1.5)
                if _h264_epoch != my_epoch:
                    break
                ring_list = list(_h264_ring)

            if not ring_list:
                continue

            if not started_on_idr:
                # Find the newest IDR keyframe in ring so playback begins immediately!
                idr_idx = -1
                for i in range(len(ring_list) - 1, -1, -1):
                    if ring_list[i][2]:
                        idr_idx = i
                        break
                if idr_idx < 0:
                    _send_native_cmd("SYNC")
                    continue
                batch = ring_list[idr_idx:]
                started_on_idr = True
            else:
                # If viewer fell far behind (> 42 frames), skip straight to newest IDR!
                if ring_list[-1][0] - last_seq > 42:
                    idr_idx = -1
                    for i in range(len(ring_list) - 1, -1, -1):
                        if ring_list[i][2] and ring_list[i][0] > last_seq:
                            idr_idx = i
                            break
                    if idr_idx >= 0:
                        batch = ring_list[idr_idx:]
                    else:
                        batch = [x for x in ring_list if x[0] > last_seq]
                else:
                    batch = [x for x in ring_list if x[0] > last_seq]

            if not batch:
                continue

            out_chunks: List[bytes] = []
            for seq, pts_ms, is_idr, avcc_sample in batch:
                last_seq = seq
                if base_pts_ms is None:
                    base_pts_ms = pts_ms
                    dts_90k = 0
                    dur_90k = default_dur_90k
                else:
                    rel_90k = max(0, (pts_ms - base_pts_ms) * 90)
                    # Strictly monotonic non-overlapping tfdt for Apple iOS ManagedMediaSource
                    dts_90k = max(rel_90k, last_end_90k)
                    dur_90k = max(1500, min(9000, dts_90k - last_dts_90k))
                last_dts_90k = dts_90k
                last_end_90k = dts_90k + dur_90k
                frag_seq += 1
                out_chunks.append(
                    fmp4_muxer.build_fragment(avcc_sample, frag_seq, dts_90k, dur_90k, is_idr)
                )

            if out_chunks:
                yield b"".join(out_chunks)
    finally:
        with _lock:
            _viewers = max(0, _viewers - 1)
            _last_viewer_ts = time.time()
        _schedule_idle_reap()


def list_media(kind: str = "all", limit: int = 80) -> Dict[str, Any]:
    kinds = ("snapshots", "alerts", "recordings") if kind == "all" else (kind,)
    out: Dict[str, List[Dict[str, Any]]] = {}
    for k in kinds:
        d = _subdir(k)
        rows = []
        try:
            for fn in os.listdir(d):
                if fn.startswith("."):
                    continue
                fp = os.path.join(d, fn)
                if not os.path.isfile(fp) or fp == _rec_file:
                    continue
                st = os.stat(fp)
                rows.append({
                    "name": fn,
                    "kind": k,
                    "size": int(st.st_size),
                    "mtime": int(st.st_mtime),
                    "time_str": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(st.st_mtime)),
                    "url": f"/api/camera/file?kind={k}&name={fn}",
                })
        except OSError:
            pass
        rows.sort(key=lambda x: x["mtime"], reverse=True)
        out[k] = rows[:limit]
    return {"ok": True, "media": out, "events": _load_events()[:40], "storage": get_storage_summary()}


def resolve_media_file(kind: str, name: str) -> str:
    safe_name = os.path.basename(str(name or "").replace("\\", "/")).strip()
    if not safe_name or safe_name.startswith(".") or "/" in safe_name:
        raise ValueError("非法文件名")
    fp = os.path.join(_subdir(kind), safe_name)
    if not os.path.isfile(fp):
        raise FileNotFoundError("文件不存在")
    return fp


def delete_media_file(kind: str, name: str) -> Dict[str, Any]:
    fp = resolve_media_file(kind, name)
    os.remove(fp)
    _invalidate_storage_cache()
    if kind == "alerts":
        with _lock:
            evs = [e for e in _load_events() if e.get("file") != os.path.basename(fp)]
            global _events_cache
            _events_cache = evs
            try:
                save_json_file(_EVENTS_PATH, evs)
            except OSError:
                pass
    return {"ok": True}
