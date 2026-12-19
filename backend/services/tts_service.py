"""Microsoft Edge Neural TTS service (free near-human Chinese audiobook voices with LRU cache & proxy fallback)."""

import asyncio
import hashlib
import threading
from collections import OrderedDict
from typing import Any, Dict, List, Optional

try:
    import edge_tts  # type: ignore
    _HAS_EDGE_TTS = True
except Exception:
    edge_tts = None
    _HAS_EDGE_TTS = False

from . import zlib_service

TTS_VOICES: List[Dict[str, str]] = [
    {"id": "zh-CN-XiaoxiaoNeural", "name": "晓晓", "desc": "温柔女声 · 通用推荐"},
    {"id": "zh-CN-YunxiNeural", "name": "云希", "desc": "磁性男声 · 小说悬疑"},
    {"id": "zh-CN-YunjianNeural", "name": "云健", "desc": "沉稳说书 · 历史评书"},
    {"id": "zh-CN-YunyangNeural", "name": "云扬", "desc": "播音男声 · 社科政论"},
    {"id": "zh-CN-XiaoyiNeural", "name": "晓伊", "desc": "灵动女声 · 轻松散文"},
    {"id": "zh-CN-liaoning-XiaobeiNeural", "name": "晓北", "desc": "东北女声 · 幽默解说"},
]
_VALID_VOICE_IDS = {v["id"] for v in TTS_VOICES}
DEFAULT_VOICE = "zh-CN-XiaoxiaoNeural"

_cache_lock = threading.RLock()
_audio_cache: "OrderedDict[str, bytes]" = OrderedDict()
_AUDIO_CACHE_MAX = 48


def list_voices() -> Dict[str, Any]:
    return {
        "ok": True,
        "available": _HAS_EDGE_TTS,
        "engine": "edge-neural" if _HAS_EDGE_TTS else "browser",
        "default_voice": DEFAULT_VOICE,
        "voices": TTS_VOICES,
    }


async def _synth_once(text: str, voice: str, rate_str: str, proxy: Optional[str]) -> bytes:
    comm = edge_tts.Communicate(text, voice=voice, rate=rate_str, proxy=proxy)
    chunks: List[bytes] = []
    async for msg in comm.stream():
        if msg.get("type") == "audio" and msg.get("data"):
            chunks.append(msg["data"])
    data = b"".join(chunks)
    if not data:
        raise RuntimeError("Edge TTS 未返回音频数据")
    return data


def _format_rate(rate: float) -> str:
    r = max(0.6, min(2.0, float(rate or 1.0)))
    pct = int(round((r - 1.0) * 100))
    return f"+{pct}%" if pct >= 0 else f"{pct}%"


def synthesize_mp3(text: str, voice: str = DEFAULT_VOICE, rate: float = 1.0) -> bytes:
    if not _HAS_EDGE_TTS:
        raise RuntimeError("服务端未安装 edge-tts 引擎")
    clean_text = " ".join(str(text or "").split()).strip()
    if not clean_text:
        raise ValueError("朗读文本不能为空")
    if len(clean_text) > 1200:
        clean_text = clean_text[:1200]

    v = str(voice or DEFAULT_VOICE).strip()
    if v not in _VALID_VOICE_IDS:
        v = DEFAULT_VOICE
    # Keep Edge TTS synthesis at neutral +0% when client adjusts HTMLAudioElement.playbackRate,
    # or honor explicit rate if passed.
    rate_str = _format_rate(rate)
    cache_key = hashlib.sha1(f"{v}|{rate_str}|{clean_text}".encode("utf-8")).hexdigest()

    with _cache_lock:
        hit = _audio_cache.get(cache_key)
        if hit is not None:
            _audio_cache.move_to_end(cache_key)
            return hit

    proxies: List[Optional[str]] = [None]
    px = zlib_service._detect_proxy()
    if px:
        proxies.append(px)

    last_err: Optional[Exception] = None
    for cand_px in proxies:
        try:
            audio = asyncio.run(asyncio.wait_for(_synth_once(clean_text, v, rate_str, cand_px), timeout=20.0))
            with _cache_lock:
                _audio_cache[cache_key] = audio
                _audio_cache.move_to_end(cache_key)
                while len(_audio_cache) > _AUDIO_CACHE_MAX:
                    _audio_cache.popitem(last=False)
            return audio
        except Exception as e:
            last_err = e
    raise RuntimeError(f"神经语音合成失败: {last_err}")
