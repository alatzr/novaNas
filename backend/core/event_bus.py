"""Thread-safe pub/sub EventBus for real-time SSE streaming with lazy system telemetry broadcaster."""

import queue
import threading
import time
from typing import Any, Callable, Dict, Optional, Set, Tuple

from .config import CONFIG
from .telemetry import (
    get_lan_ip,
    get_services_status,
    read_battery,
    read_cpu_percent,
    read_disk,
    read_memory,
    read_net_speed,
    read_uptime,
)


def get_system_stats() -> Dict[str, Any]:
    """Collect a full system telemetry snapshot matching GET /api/system."""
    return {
        "device": "Huawei nova 2s (Kirin 960)",
        "ip": get_lan_ip(),
        "uptime": read_uptime(),
        "cpu": read_cpu_percent(),
        "memory": read_memory(),
        "disk": read_disk(),
        "net": read_net_speed(),
        "battery": read_battery(),
        "services": get_services_status(),
        "default_password_changed": CONFIG.get("default_password_changed", False),
        "ts": int(time.time()),
    }


class Subscription:
    """Queue-backed subscription handle for a single SSE client."""

    def __init__(self, bus: "EventBus", channel: str, maxsize: int = 32):
        self._bus = bus
        self.channel = channel
        self._queue: "queue.Queue[Tuple[str, Any]]" = queue.Queue(maxsize=maxsize)
        self._closed = False

    def push(self, event: str, data: Any) -> bool:
        if self._closed:
            return False
        item = (event, data)
        try:
            self._queue.put_nowait(item)
            return True
        except queue.Full:
            # Drop oldest stale frame so slow clients never block publishers
            try:
                self._queue.get_nowait()
            except queue.Empty:
                pass
            try:
                self._queue.put_nowait(item)
                return True
            except queue.Full:
                return False

    def get(self, timeout: Optional[float] = 20.0) -> Tuple[str, Any]:
        return self._queue.get(timeout=timeout)

    def close(self) -> None:
        if not self._closed:
            self._closed = True
            self._bus.unsubscribe(self.channel, self)

    def __enter__(self) -> "Subscription":
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self.close()


class EventBus:
    """Thread-safe pub/sub broker with a zero-idle-CPU lazy system stats broadcaster."""

    def __init__(
        self,
        system_interval: float = 3.0,
        stats_provider: Optional[Callable[[], Dict[str, Any]]] = None,
    ):
        self._lock = threading.RLock()
        self._channels: Dict[str, Set[Subscription]] = {}
        self._sys_interval = max(0.5, float(system_interval))
        self._stats_provider = stats_provider or get_system_stats
        self._snapshot_lock = threading.Lock()
        self._sys_cond = threading.Condition(self._lock)
        self._sys_thread: Optional[threading.Thread] = None
        self._stop_flag = False
        self._last_system_snapshot: Optional[Dict[str, Any]] = None
        self._last_system_ts: float = 0.0

    def subscribe(self, channel: str, maxsize: int = 32) -> Subscription:
        sub = Subscription(self, channel, maxsize=maxsize)
        with self._sys_cond:
            subs = self._channels.setdefault(channel, set())
            subs.add(sub)
            if channel == "system":
                self._ensure_system_broadcaster_locked()
                self._sys_cond.notify_all()
        return sub

    def unsubscribe(self, channel: str, sub: Subscription) -> None:
        with self._sys_cond:
            subs = self._channels.get(channel)
            if subs and sub in subs:
                subs.discard(sub)
                if not subs:
                    self._channels.pop(channel, None)
                if channel == "system":
                    self._sys_cond.notify_all()

    def subscriber_count(self, channel: Optional[str] = None) -> int:
        with self._lock:
            if channel is not None:
                return len(self._channels.get(channel, ()))
            return sum(len(s) for s in self._channels.values())

    def publish(self, channel: str, event: str, data: Any) -> int:
        with self._lock:
            subs = list(self._channels.get(channel, ()))
        delivered = 0
        for sub in subs:
            if sub.push(event, data):
                delivered += 1
        return delivered

    def get_system_snapshot(self, max_age: float = 1.5) -> Dict[str, Any]:
        with self._snapshot_lock:
            now = time.monotonic()
            if self._last_system_snapshot is not None and (now - self._last_system_ts) <= max_age:
                return dict(self._last_system_snapshot)
            stats = self._stats_provider()
            self._last_system_snapshot = stats
            self._last_system_ts = time.monotonic()
            return dict(stats)

    def _ensure_system_broadcaster_locked(self) -> None:
        if self._stop_flag:
            return
        if self._sys_thread is None or not self._sys_thread.is_alive():
            self._sys_thread = threading.Thread(
                target=self._system_broadcaster_loop,
                name="novanas-eventbus-system",
                daemon=True,
            )
            self._sys_thread.start()

    def _system_broadcaster_loop(self) -> None:
        while True:
            with self._sys_cond:
                while not self._stop_flag and not self._channels.get("system"):
                    # Zero idle wakeups when no SSE client is subscribed to 'system'
                    self._sys_cond.wait()
                if self._stop_flag:
                    return
                # Wait one polling interval; wakes early if stopped or all subscribers disconnect
                self._sys_cond.wait_for(
                    lambda: self._stop_flag or not self._channels.get("system"),
                    timeout=self._sys_interval,
                )
                if self._stop_flag:
                    return
                if not self._channels.get("system"):
                    continue
            try:
                stats = self.get_system_snapshot(max_age=0.25)
                self.publish("system", "system", stats)
            except Exception:
                # Never kill the background broadcaster on a transient telemetry glitch
                pass

    def stop(self) -> None:
        with self._sys_cond:
            self._stop_flag = True
            self._sys_cond.notify_all()


event_bus = EventBus(system_interval=3.0)
