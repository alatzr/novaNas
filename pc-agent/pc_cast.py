#!/usr/bin/env python3
"""
NovaNAS PC LAN WebRTC Screen Cast + Virtual Xbox 360 Gamepad
(Fedora GNOME Wayland + Intel Arc VA-API + Linux uinput)

Zero-Sunshine, zero extra third-party software:
  - Captures Wayland desktop via xdg-desktop-portal ScreenCast (persist_mode=2) + PipeWire
  - Scales & encodes H.264 on Intel Arc GPU (vapostproc + vah264enc, zero B-frames, 1080p60 20Mbps)
  - Captures system stereo audio via PipeWire/PulseAudio monitor -> Opus 48kHz 128kbps
  - Streams directly over wired LAN via GStreamer webrtcbin (single-POST SDP answer)
  - Receives low-latency Gamepad input over unordered WebRTC DataChannel -> Linux /dev/uinput Xbox 360 Controller
"""

import fcntl
import json
import os
import re
import secrets
import struct
import subprocess
import threading
import time
from typing import Optional

import gi

# Ensure user-space GStreamer plugins (e.g. libgstnice.so for webrtcbin ICE) are discovered
_user_gst_dir = os.path.expanduser("~/.local/share/gstreamer-1.0/plugins")
if os.path.isdir(_user_gst_dir):
    _cur_gst = os.environ.get("GST_PLUGIN_PATH", "")
    if _user_gst_dir not in _cur_gst.split(":"):
        os.environ["GST_PLUGIN_PATH"] = f"{_user_gst_dir}:{_cur_gst}" if _cur_gst else _user_gst_dir

gi.require_version("GLib", "2.0")
gi.require_version("Gio", "2.0")
gi.require_version("Gst", "1.0")
gi.require_version("GstWebRTC", "1.0")
gi.require_version("GstSdp", "1.0")

from gi.repository import Gio, GLib, Gst, GstSdp, GstWebRTC  # noqa: E402

Gst.init(None)

STATE_DIR = os.path.expanduser("~/.local/share/novanas-agent")
RESTORE_TOKEN_FILE = os.path.join(STATE_DIR, "cast_restore_token")

PRESETS = {
    "1080p60": {"width": 1920, "height": 1080, "fps": 60, "bitrate": 8000, "cpb": 700},
    "1080p30": {"width": 1920, "height": 1080, "fps": 30, "bitrate": 5000, "cpb": 500},
    "2k60": {"width": 2560, "height": 1440, "fps": 60, "bitrate": 11000, "cpb": 1000},
}

_glib_loop: Optional[GLib.MainLoop] = None
_glib_lock = threading.Lock()


def _ensure_glib_loop():
    global _glib_loop
    with _glib_lock:
        if _glib_loop is not None:
            return
        _glib_loop = GLib.MainLoop()
        t = threading.Thread(target=_glib_loop.run, name="novanas-cast-glib", daemon=True)
        t.start()


def _read_restore_token() -> str:
    try:
        if os.path.isfile(RESTORE_TOKEN_FILE):
            return open(RESTORE_TOKEN_FILE, "r", encoding="utf-8").read().strip()
    except OSError:
        pass
    return ""


def _save_restore_token(tok: str):
    if not tok:
        return
    try:
        os.makedirs(STATE_DIR, exist_ok=True)
        with open(RESTORE_TOKEN_FILE, "w", encoding="utf-8") as f:
            f.write(tok.strip() + "\n")
        os.chmod(RESTORE_TOKEN_FILE, 0o600)
    except OSError:
        pass


def _clear_restore_token():
    try:
        if os.path.isfile(RESTORE_TOKEN_FILE):
            os.remove(RESTORE_TOKEN_FILE)
    except OSError:
        pass


def _detect_audio_monitor() -> str:
    """Resolve current PipeWire default audio sink monitor device name."""
    try:
        out = subprocess.check_output(
            ["wpctl", "inspect", "@DEFAULT_AUDIO_SINK@"],
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=3,
        )
        m = re.search(r'node\.name\s*=\s*"([^"]+)"', out)
        if m:
            return m.group(1).strip() + ".monitor"
    except Exception:
        pass
    try:
        out = subprocess.check_output(
            ["pactl", "get-default-sink"],
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=3,
        ).strip()
        if out:
            return out + ".monitor"
    except Exception:
        pass
    return ""


def _pick_sdp_payload_types(offer_sdp: str) -> tuple[int, int]:
    """Extract preferred H.264 (Constrained Baseline / Main) and Opus payload types from client Offer SDP."""
    h264_pts = []
    h264_fmtp = {}
    opus_pt = 111
    in_section = ""
    for raw_line in offer_sdp.splitlines():
        line = raw_line.strip()
        if line.startswith("m=video"):
            in_section = "video"
        elif line.startswith("m=audio"):
            in_section = "audio"
        elif line.startswith("a=rtpmap:"):
            m = re.match(r"a=rtpmap:(\d+)\s+([^/\s]+)/(\d+)", line, re.I)
            if not m:
                continue
            pt = int(m.group(1))
            codec = m.group(2).lower()
            if in_section == "video" and codec == "h264":
                h264_pts.append(pt)
            elif in_section == "audio" and codec == "opus":
                opus_pt = pt
        elif line.startswith("a=fmtp:") and in_section == "video":
            m = re.match(r"a=fmtp:(\d+)\s+(.*)", line)
            if m:
                h264_fmtp[int(m.group(1))] = m.group(2).lower()

    chosen_h264 = 96
    if h264_pts:
        def score_pt(pt: int) -> int:
            fmt = h264_fmtp.get(pt, "")
            s = 0
            if "packetization-mode=1" in fmt:
                s += 10
            if "profile-level-id=42e0" in fmt:
                s += 8
            elif "profile-level-id=4200" in fmt:
                s += 6
            elif "profile-level-id=4d00" in fmt or "profile-level-id=6400" in fmt:
                s += 4
            return s

        h264_pts.sort(key=score_pt, reverse=True)
        chosen_h264 = h264_pts[0]
    return chosen_h264, opus_pt


class VirtualXboxGamepad:
    """
    Pure-Python Linux /dev/uinput Microsoft Xbox 360 Controller (045e:028e).
    Recognized natively by Steam, Proton, RetroArch, Wine, and all Linux games.
    """

    UI_SET_EVBIT = 0x40045564
    UI_SET_KEYBIT = 0x40045565
    UI_SET_ABSBIT = 0x40045567
    UI_DEV_CREATE = 0x5501
    UI_DEV_DESTROY = 0x5502
    UI_DEV_SETUP = 0x405C5503
    UI_ABS_SETUP = 0x401C5504

    EV_SYN = 0x00
    EV_KEY = 0x01
    EV_ABS = 0x03
    SYN_REPORT = 0x00

    # Standard W3C Gamepad button index -> Linux Xbox 360 key code
    # Index 6/7 are analog LT/RT (handled as ABS_Z/ABS_RZ); 12..15 are D-Pad (handled as ABS_HAT0X/Y)
    BTN_MAP = {
        0: 0x130,   # A / BTN_SOUTH
        1: 0x131,   # B / BTN_EAST
        2: 0x133,   # X / BTN_WEST
        3: 0x134,   # Y / BTN_NORTH
        4: 0x136,   # LB / BTN_TL
        5: 0x137,   # RB / BTN_TR
        8: 0x13A,   # Back / Select
        9: 0x13B,   # Start
        10: 0x13D,  # L3 / BTN_THUMBL
        11: 0x13E,  # R3 / BTN_THUMBR
        16: 0x13C,  # Guide / Home
    }

    ABS_AXES = [
        (0x00, -32768, 32767, 16, 128),  # ABS_X  (Left Stick X)
        (0x01, -32768, 32767, 16, 128),  # ABS_Y  (Left Stick Y)
        (0x02, 0, 255, 0, 0),            # ABS_Z  (LT)
        (0x03, -32768, 32767, 16, 128),  # ABS_RX (Right Stick X)
        (0x04, -32768, 32767, 16, 128),  # ABS_RY (Right Stick Y)
        (0x05, 0, 255, 0, 0),            # ABS_RZ (RT)
        (0x10, -1, 1, 0, 0),             # ABS_HAT0X (D-Pad X)
        (0x11, -1, 1, 0, 0),             # ABS_HAT0Y (D-Pad Y)
    ]

    def __init__(self):
        self.fd: Optional[int] = None
        self._lock = threading.Lock()
        self._prev_btns: int = 0
        self._prev_axes: dict[int, int] = {}

    def open(self) -> bool:
        with self._lock:
            if self.fd is not None:
                return True
            try:
                fd = os.open("/dev/uinput", os.O_WRONLY | os.O_NONBLOCK)
            except OSError:
                return False
            try:
                fcntl.ioctl(fd, self.UI_SET_EVBIT, self.EV_KEY)
                fcntl.ioctl(fd, self.UI_SET_EVBIT, self.EV_ABS)
                for code in self.BTN_MAP.values():
                    fcntl.ioctl(fd, self.UI_SET_KEYBIT, code)
                for code, mn, mx, fuzz, flat in self.ABS_AXES:
                    fcntl.ioctl(fd, self.UI_SET_ABSBIT, code)
                    abs_setup = struct.pack("=HHiiiiii", code, 0, 0, mn, mx, fuzz, flat, 0)
                    fcntl.ioctl(fd, self.UI_ABS_SETUP, abs_setup)

                # Microsoft X-Box 360 pad (BUS_USB=0x03, vendor=0x045e, product=0x028e, version=0x0110)
                name_bytes = b"NovaNAS Virtual Xbox 360 Pad".ljust(80, b"\x00")[:80]
                dev_setup = struct.pack("=HHHH80sI", 0x03, 0x045E, 0x028E, 0x0110, name_bytes, 0)
                fcntl.ioctl(fd, self.UI_DEV_SETUP, dev_setup)
                fcntl.ioctl(fd, self.UI_DEV_CREATE)
                self.fd = fd
                self._prev_btns = 0
                self._prev_axes = {}
                return True
            except Exception:
                try:
                    os.close(fd)
                except OSError:
                    pass
                return False

    def _emit_events(self, events: list[tuple[int, int, int]]):
        if self.fd is None or not events:
            return
        buf = bytearray()
        for ev_type, code, val in events:
            buf += struct.pack("llHHi", 0, 0, ev_type, code, int(val))
        buf += struct.pack("llHHi", 0, 0, self.EV_SYN, self.SYN_REPORT, 0)
        try:
            os.write(self.fd, buf)
        except OSError:
            pass

    def apply_state(self, btn_mask: int, lx: int, ly: int, rx: int, ry: int, lt: int, rt: int):
        """Apply compact gamepad state from WebRTC DataChannel."""
        with self._lock:
            if self.fd is None:
                return
            events: list[tuple[int, int, int]] = []
            diff = btn_mask ^ self._prev_btns
            if diff:
                for idx, key_code in self.BTN_MAP.items():
                    bit = 1 << idx
                    if diff & bit:
                        events.append((self.EV_KEY, key_code, 1 if (btn_mask & bit) else 0))
                self._prev_btns = btn_mask

            # D-Pad: bits 12=Up, 13=Down, 14=Left, 15=Right
            hat_x = (1 if (btn_mask & (1 << 15)) else 0) - (1 if (btn_mask & (1 << 14)) else 0)
            hat_y = (1 if (btn_mask & (1 << 13)) else 0) - (1 if (btn_mask & (1 << 12)) else 0)

            axis_vals = {
                0x00: max(-32768, min(32767, int(lx))),
                0x01: max(-32768, min(32767, int(ly))),
                0x02: max(0, min(255, int(lt))),
                0x03: max(-32768, min(32767, int(rx))),
                0x04: max(-32768, min(32767, int(ry))),
                0x05: max(0, min(255, int(rt))),
                0x10: hat_x,
                0x11: hat_y,
            }
            for code, val in axis_vals.items():
                if self._prev_axes.get(code) != val:
                    events.append((self.EV_ABS, code, val))
                    self._prev_axes[code] = val

            if events:
                self._emit_events(events)

    def reset_neutral(self):
        self.apply_state(0, 0, 0, 0, 0, 0, 0)

    def close(self):
        with self._lock:
            if self.fd is None:
                return
            try:
                fcntl.ioctl(self.fd, self.UI_DEV_DESTROY)
            except Exception:
                pass
            try:
                os.close(self.fd)
            except OSError:
                pass
            self.fd = None
            self._prev_btns = 0
            self._prev_axes = {}


class PortalScreenCastSession:
    """Manages one xdg-desktop-portal ScreenCast session and its PipeWire remote FD."""

    PORTAL_BUS = "org.freedesktop.portal.Desktop"
    PORTAL_PATH = "/org/freedesktop/portal/desktop"
    SCREENCAST_IFACE = "org.freedesktop.portal.ScreenCast"
    REQUEST_IFACE = "org.freedesktop.portal.Request"
    SESSION_IFACE = "org.freedesktop.portal.Session"

    def __init__(self):
        self.bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        self.sender_part = self.bus.get_unique_name().lstrip(":").replace(".", "_")
        self.session_handle: Optional[str] = None
        self.pw_fd: Optional[int] = None
        self.node_id: Optional[int] = None

    def _call_portal_request(
        self,
        method: str,
        prefix_sig: str,
        prefix_vals: tuple,
        opts: dict,
        timeout_sec: float = 45.0,
    ):
        token = f"novanas_{secrets.token_hex(6)}"
        expected_req_path = f"/org/freedesktop/portal/desktop/request/{self.sender_part}/{token}"
        done = threading.Event()
        result_box = {"code": -1, "results": {}}

        def on_signal(_conn, _sender, _obj_path, _iface, _sig, params):
            code, results = params.unpack()
            result_box["code"] = int(code)
            result_box["results"] = results or {}
            done.set()

        sub_id = self.bus.signal_subscribe(
            self.PORTAL_BUS,
            self.REQUEST_IFACE,
            "Response",
            expected_req_path,
            None,
            Gio.DBusSignalFlags.NO_MATCH_RULE,
            on_signal,
        )
        try:
            full_opts = dict(opts)
            full_opts["handle_token"] = GLib.Variant("s", token)
            full_args = GLib.Variant(f"({prefix_sig}a{{sv}})", (*prefix_vals, full_opts))
            self.bus.call_sync(
                self.PORTAL_BUS,
                self.PORTAL_PATH,
                self.SCREENCAST_IFACE,
                method,
                full_args,
                None,
                Gio.DBusCallFlags.NONE,
                15000,
                None,
            )
            if not done.wait(timeout_sec):
                raise TimeoutError(f"桌面共享授权超时（请在电脑屏幕点击「共享」）: {method}")
            if result_box["code"] != 0:
                raise RuntimeError(f"桌面共享被取消或拒绝 (code={result_box['code']})")
            return result_box["results"]
        finally:
            self.bus.signal_unsubscribe(sub_id)

    def open(self, allow_retry_without_token: bool = True) -> tuple[int, int]:
        _ensure_glib_loop()
        saved_tok = _read_restore_token()
        try:
            sess_tok = f"novanas_s_{secrets.token_hex(6)}"
            res1 = self._call_portal_request(
                "CreateSession",
                "",
                (),
                {"session_handle_token": GLib.Variant("s", sess_tok)},
                timeout_sec=12.0,
            )
            self.session_handle = str(res1.get("session_handle") or "")
            if not self.session_handle:
                raise RuntimeError("CreateSession 未返回 session_handle")

            sel_opts = {
                "types": GLib.Variant("u", 1),
                "multiple": GLib.Variant("b", False),
                "cursor_mode": GLib.Variant("u", 2),
                "persist_mode": GLib.Variant("u", 2),
            }
            if saved_tok:
                sel_opts["restore_token"] = GLib.Variant("s", saved_tok)

            self._call_portal_request(
                "SelectSources",
                "o",
                (self.session_handle,),
                sel_opts,
                timeout_sec=12.0,
            )

            res3 = self._call_portal_request(
                "Start",
                "os",
                (self.session_handle, ""),
                {},
                timeout_sec=60.0,
            )
            new_tok = str(res3.get("restore_token") or "")
            if new_tok:
                _save_restore_token(new_tok)

            streams = res3.get("streams") or []
            if not streams:
                raise RuntimeError("桌面共享未返回视频流节点")
            self.node_id = int(streams[0][0])

            ret, fd_list = self.bus.call_with_unix_fd_list_sync(
                self.PORTAL_BUS,
                self.PORTAL_PATH,
                self.SCREENCAST_IFACE,
                "OpenPipeWireRemote",
                GLib.Variant("(oa{sv})", (self.session_handle, {})),
                GLib.VariantType("(h)"),
                Gio.DBusCallFlags.NONE,
                10000,
                None,
                None,
            )
            fd_idx = int(ret.unpack()[0])
            self.pw_fd = int(fd_list.steal_fds()[fd_idx])
            return self.pw_fd, self.node_id
        except Exception:
            self.close()
            if saved_tok and allow_retry_without_token:
                _clear_restore_token()
                return self.open(allow_retry_without_token=False)
            raise

    def close(self):
        if self.pw_fd is not None:
            try:
                os.close(self.pw_fd)
            except OSError:
                pass
            self.pw_fd = None
        if self.session_handle:
            try:
                self.bus.call_sync(
                    self.PORTAL_BUS,
                    self.session_handle,
                    self.SESSION_IFACE,
                    "Close",
                    None,
                    None,
                    Gio.DBusCallFlags.NONE,
                    3000,
                    None,
                )
            except Exception:
                pass
            self.session_handle = None
        self.node_id = None


class WebRtcCastManager:
    """Manages cast tickets, active Arc VA-API WebRTC stream, and virtual Xbox 360 gamepad."""

    def __init__(self):
        self._lock = threading.Lock()
        self._tickets: dict[str, float] = {}
        self._active_id: Optional[str] = None
        self._portal: Optional[PortalScreenCastSession] = None
        self._pipeline: Optional[Gst.Pipeline] = None
        self._webrtc: Optional[Gst.Element] = None
        self._gamepad: Optional[VirtualXboxGamepad] = None
        self._data_channel = None
        self._started_at: float = 0.0
        self._quality: str = "1080p60"
        self._audio_enabled: bool = True
        self._gamepad_ready: bool = False
        self._disconnect_timer: Optional[threading.Timer] = None

    def mint_ticket(self, ttl_sec: int = 180) -> dict:
        now = time.time()
        tok = secrets.token_urlsafe(24)
        with self._lock:
            self._tickets = {k: v for k, v in self._tickets.items() if v > now}
            self._tickets[tok] = now + ttl_sec
        return {
            "ok": True,
            "ticket": tok,
            "expires_in": ttl_sec,
            "has_restore_token": bool(_read_restore_token()),
            "uinput_ready": os.access("/dev/uinput", os.W_OK),
        }

    def verify_ticket(self, tok: str) -> bool:
        if not tok:
            return False
        now = time.time()
        with self._lock:
            return self._tickets.get(tok, 0.0) > now

    def status(self) -> dict:
        with self._lock:
            return {
                "ok": True,
                "active": self._pipeline is not None,
                "session_id": self._active_id or "",
                "quality": self._quality,
                "audio": self._audio_enabled,
                "gamepad": self._gamepad_ready,
                "uptime": round(time.time() - self._started_at, 1) if self._pipeline else 0.0,
                "has_restore_token": bool(_read_restore_token()),
                "uinput_ready": os.access("/dev/uinput", os.W_OK),
                "encoder": "Intel Arc VA-API (vah264enc)",
            }

    def stop(self, session_id: str = "") -> dict:
        with self._lock:
            if session_id and self._active_id and session_id != self._active_id:
                return {"ok": True, "stopped": False}
            self._teardown_locked()
            return {"ok": True, "stopped": True}

    def _teardown_locked(self):
        if self._disconnect_timer:
            try:
                self._disconnect_timer.cancel()
            except Exception:
                pass
            self._disconnect_timer = None
        if self._gamepad is not None:
            try:
                self._gamepad.reset_neutral()
                self._gamepad.close()
            except Exception:
                pass
            self._gamepad = None
        self._gamepad_ready = False
        self._data_channel = None
        if self._pipeline is not None:
            try:
                self._pipeline.set_state(Gst.State.NULL)
            except Exception:
                pass
            self._pipeline = None
        self._webrtc = None
        if self._portal is not None:
            try:
                self._portal.close()
            except Exception:
                pass
            self._portal = None
        self._active_id = None
        self._started_at = 0.0

    def _schedule_disconnect_cleanup(self, sid: str):
        def _do():
            self.stop(sid)

        with self._lock:
            if self._active_id != sid:
                return
            if self._disconnect_timer:
                self._disconnect_timer.cancel()
            self._disconnect_timer = threading.Timer(5.0, _do)
            self._disconnect_timer.daemon = True
            self._disconnect_timer.start()

    def _cancel_disconnect_cleanup(self):
        with self._lock:
            if self._disconnect_timer:
                self._disconnect_timer.cancel()
                self._disconnect_timer = None

    def _attach_data_channel(self, channel, gamepad: VirtualXboxGamepad):
        self._data_channel = channel

        def on_msg_string(_ch, msg_str):
            if not msg_str:
                return
            try:
                d = json.loads(msg_str)
                if d.get("t") == "gp":
                    gamepad.apply_state(
                        int(d.get("b", 0)),
                        int(d.get("lx", 0)),
                        int(d.get("ly", 0)),
                        int(d.get("rx", 0)),
                        int(d.get("ry", 0)),
                        int(d.get("lt", 0)),
                        int(d.get("rt", 0)),
                    )
            except Exception:
                pass

        def on_msg_data(_ch, glib_bytes):
            if not glib_bytes:
                return
            try:
                raw = glib_bytes.get_data()
                # Compact 14-byte binary packet: <IhhhhBB (btn_mask, lx, ly, rx, ry, lt, rt)
                if raw and len(raw) >= 14:
                    b, lx, ly, rx, ry, lt, rt = struct.unpack_from("<IhhhhBB", raw, 0)
                    gamepad.apply_state(b, lx, ly, rx, ry, lt, rt)
            except Exception:
                pass

        def on_close(_ch):
            gamepad.reset_neutral()

        channel.connect("on-message-string", on_msg_string)
        channel.connect("on-message-data", on_msg_data)
        channel.connect("on-close", on_close)

    def start_offer(self, offer_sdp: str, quality: str = "1080p60", want_audio: bool = True) -> dict:
        if not offer_sdp or "v=0" not in offer_sdp:
            raise ValueError("无效的 WebRTC Offer SDP")

        _ensure_glib_loop()
        preset_key = quality if quality in PRESETS else "1080p60"
        preset = PRESETS[preset_key]
        h264_pt, opus_pt = _pick_sdp_payload_types(offer_sdp)
        audio_dev = _detect_audio_monitor() if want_audio else ""
        offer_has_audio = "m=audio" in offer_sdp

        with self._lock:
            self._teardown_locked()

        portal = PortalScreenCastSession()
        pw_fd, node_id = portal.open()

        gamepad = VirtualXboxGamepad()
        gp_ok = gamepad.open()

        use_audio = bool(want_audio and offer_has_audio and audio_dev)
        sid = secrets.token_hex(8)

        # Use Intel Arc zero-copy DMABuf -> VAMemory hardware scaling + fixed-rate CBR
        has_vapost = Gst.ElementFactory.find("vapostproc") is not None
        keepalive_ms = 16 if preset["fps"] >= 50 else 33
        cpb_size = preset.get("cpb", 800)

        def make_desc(profile: str, mode: str) -> str:
            if mode == "va_zero_copy":
                cap_chain = (
                    f"pipewiresrc fd={pw_fd} path={node_id} do-timestamp=true keepalive-time={keepalive_ms} resend-last=true ! "
                    f"videorate drop-only=true ! "
                    f"vapostproc ! "
                    f"video/x-raw(memory:VAMemory),width={preset['width']},height={preset['height']},format=NV12,framerate={preset['fps']}/1 ! "
                )
            elif mode == "va_sys":
                cap_chain = (
                    f"pipewiresrc fd={pw_fd} path={node_id} do-timestamp=true keepalive-time={keepalive_ms} resend-last=true ! "
                    f"videorate drop-only=true ! "
                    f"vapostproc ! "
                    f"video/x-raw,width={preset['width']},height={preset['height']},format=NV12,framerate={preset['fps']}/1 ! "
                )
            else:
                cap_chain = (
                    f"pipewiresrc fd={pw_fd} path={node_id} do-timestamp=true keepalive-time={keepalive_ms} resend-last=true ! "
                    f"videorate drop-only=true ! "
                    f"videoconvert ! videoscale method=0 ! "
                    f"video/x-raw,width={preset['width']},height={preset['height']},format=NV12,framerate={preset['fps']}/1 ! "
                )
            cabac_flag = "false" if profile == "constrained-baseline" else "true"
            vb = (
                f"{cap_chain}"
                f"queue max-size-buffers=2 max-size-bytes=0 max-size-time=0 leaky=downstream ! "
                f"vah264enc rate-control=cbr bitrate={preset['bitrate']} cpb-size={cpb_size} "
                f"min-qp=22 max-qp=42 b-frames=0 ref-frames=1 key-int-max={preset['fps'] * 3} "
                f"target-usage=7 cabac={cabac_flag} aud=false ! "
                f"video/x-h264,profile={profile},stream-format=byte-stream,alignment=au ! "
                f"h264parse ! "
                f"rtph264pay config-interval=-1 mtu=1200 pt={h264_pt} ! "
                f"application/x-rtp,media=video,encoding-name=H264,payload={h264_pt},clock-rate=90000 ! "
                f"webrtc."
            )
            ab = ""
            if use_audio:
                safe_dev = audio_dev.replace('"', "")
                ab = (
                    f' pulsesrc device="{safe_dev}" do-timestamp=true provide-clock=false buffer-time=20000 latency-time=10000 ! '
                    f"audio/x-raw,channels=2,rate=48000 ! "
                    f"queue max-size-buffers=4 leaky=downstream ! "
                    f"opusenc bitrate=128000 frame-size=20 audio-type=restricted-lowdelay ! "
                    f"rtpopuspay pt={opus_pt} ! "
                    f"application/x-rtp,media=audio,encoding-name=OPUS,payload={opus_pt},clock-rate=48000 ! "
                    f"webrtc."
                )
            return f"webrtcbin name=webrtc bundle-policy=max-bundle latency=15 {vb}{ab}"

        pipeline = None
        last_err = None
        modes = ("va_zero_copy", "va_sys", "sw_scale") if has_vapost else ("sw_scale",)
        for prof in ("constrained-baseline", "main"):
            for m in modes:
                try:
                    pipeline = Gst.parse_launch(make_desc(prof, m))
                    break
                except Exception as e:
                    last_err = e
            if pipeline is not None:
                break

        if pipeline is None:
            gamepad.close()
            portal.close()
            raise RuntimeError(f"GStreamer 硬件编码管线构建失败: {last_err}")

        webrtc = pipeline.get_by_name("webrtc")
        if webrtc is None:
            pipeline.set_state(Gst.State.NULL)
            gamepad.close()
            portal.close()
            raise RuntimeError("未找到 webrtcbin 元素")

        answer_ready = threading.Event()
        ice_done = threading.Event()
        err_box = {"err": None}

        def on_data_channel(_elem, channel):
            self._attach_data_channel(channel, gamepad)

        def on_ice_gathering_state(_elem, _pspec):
            st = webrtc.get_property("ice-gathering-state")
            if st == GstWebRTC.WebRTCICEGatheringState.COMPLETE:
                ice_done.set()

        def on_ice_conn_state(_elem, _pspec):
            st = webrtc.get_property("ice-connection-state")
            if st in (GstWebRTC.WebRTCICEConnectionState.CONNECTED, GstWebRTC.WebRTCICEConnectionState.COMPLETED):
                self._cancel_disconnect_cleanup()
            elif st in (GstWebRTC.WebRTCICEConnectionState.FAILED, GstWebRTC.WebRTCICEConnectionState.CLOSED):
                threading.Thread(target=self.stop, args=(sid,), daemon=True).start()
            elif st == GstWebRTC.WebRTCICEConnectionState.DISCONNECTED:
                self._schedule_disconnect_cleanup(sid)

        def on_bus_message(_bus, msg):
            if msg.type == Gst.MessageType.ERROR:
                err, dbg = msg.parse_error()
                err_box["err"] = f"{err.message} ({dbg or ''})"
                answer_ready.set()
                ice_done.set()
                threading.Thread(target=self.stop, args=(sid,), daemon=True).start()

        webrtc.connect("on-data-channel", on_data_channel)
        webrtc.connect("notify::ice-gathering-state", on_ice_gathering_state)
        webrtc.connect("notify::ice-connection-state", on_ice_conn_state)

        # Pre-enable NACK on existing video transceiver before SDP negotiation
        try:
            for idx in range(4):
                tr = webrtc.emit("get-transceiver", idx)
                if tr is None:
                    break
                tr.set_property("do-nack", True)
        except Exception:
            pass

        bus = pipeline.get_bus()
        bus.add_signal_watch()
        bus.connect("message", on_bus_message)

        res_sdp, sdp_msg = GstSdp.SDPMessage.new_from_text(offer_sdp)
        if res_sdp != GstSdp.SDPResult.OK:
            pipeline.set_state(Gst.State.NULL)
            gamepad.close()
            portal.close()
            raise ValueError("解析客户端 Offer SDP 失败")

        offer = GstWebRTC.WebRTCSessionDescription.new(GstWebRTC.WebRTCSDPType.OFFER, sdp_msg)

        def on_answer_created(promise):
            try:
                reply = promise.get_reply()
                if not reply or reply.has_field("error"):
                    err_box["err"] = str(reply.get_value("error") if reply else "create-answer 失败")
                    answer_ready.set()
                    return
                ans = reply.get_value("answer")
                p_local = Gst.Promise.new()
                webrtc.emit("set-local-description", ans, p_local)
                answer_ready.set()
            except Exception as ex:
                err_box["err"] = str(ex)
                answer_ready.set()

        def on_remote_set(_promise):
            # Enable RTP NACK retransmission on video transceiver so any single dropped UDP packet
            # recovers in <1ms over wired LAN instead of freezing until the next IDR keyframe!
            try:
                for idx in range(4):
                    tr = webrtc.emit("get-transceiver", idx)
                    if tr is None:
                        break
                    if tr.get_property("kind") == GstWebRTC.WebRTCKind.VIDEO:
                        tr.set_property("do-nack", True)
            except Exception:
                pass
            p_ans = Gst.Promise.new_with_change_func(on_answer_created)
            webrtc.emit("create-answer", None, p_ans)

        ret_state = pipeline.set_state(Gst.State.PLAYING)
        if ret_state == Gst.StateChangeReturn.FAILURE:
            pipeline.set_state(Gst.State.NULL)
            gamepad.close()
            portal.close()
            raise RuntimeError("Arc B580 硬件编码管线启动失败")

        p_rem = Gst.Promise.new_with_change_func(on_remote_set)
        webrtc.emit("set-remote-description", offer, p_rem)

        if not answer_ready.wait(8.0):
            pipeline.set_state(Gst.State.NULL)
            gamepad.close()
            portal.close()
            raise TimeoutError("生成 WebRTC Answer 超时")
        if err_box["err"]:
            pipeline.set_state(Gst.State.NULL)
            gamepad.close()
            portal.close()
            raise RuntimeError(err_box["err"])

        ice_done.wait(2.5)
        local_desc = webrtc.get_property("local-description")
        if not local_desc or not local_desc.sdp:
            pipeline.set_state(Gst.State.NULL)
            gamepad.close()
            portal.close()
            raise RuntimeError("未能获取完整的本地 Answer SDP")

        answer_sdp = local_desc.sdp.as_text()

        with self._lock:
            self._active_id = sid
            self._portal = portal
            self._pipeline = pipeline
            self._webrtc = webrtc
            self._gamepad = gamepad
            self._gamepad_ready = gp_ok
            self._started_at = time.time()
            self._quality = preset_key
            self._audio_enabled = use_audio

        return {
            "ok": True,
            "session_id": sid,
            "sdp": answer_sdp,
            "quality": preset_key,
            "audio": use_audio,
            "gamepad": gp_ok,
            "width": preset["width"],
            "height": preset["height"],
            "fps": preset["fps"],
            "bitrate_kbps": preset["bitrate"],
        }


_manager: Optional[WebRtcCastManager] = None
_manager_lock = threading.Lock()


def get_cast_manager() -> WebRtcCastManager:
    global _manager
    with _manager_lock:
        if _manager is None:
            _manager = WebRtcCastManager()
        return _manager
