"""Shared CPU budget for the phone's image compressor and video player."""
import threading
import time
from collections import deque
from contextlib import contextmanager

_capacity = 3
_free = _capacity
_condition = threading.Condition()
_waiting = deque()


def status():
    with _condition:
        return {"waiting": len(_waiting), "used": _capacity - _free}


@contextmanager
def reserve(wanted, minimum=1, timeout=None):
    """Grant the oldest request as many available slots as it can use."""
    global _free
    ticket = object()
    deadline = time.monotonic() + timeout if timeout is not None else None
    with _condition:
        _waiting.append(ticket)
        try:
            while _waiting[0] is not ticket or _free < minimum:
                remaining = None if deadline is None else deadline - time.monotonic()
                if remaining is not None and remaining <= 0:
                    raise TimeoutError("媒体任务繁忙，请稍后重试")
                _condition.wait(remaining)
            granted = min(wanted, _free)
            _free -= granted
        finally:
            _waiting.remove(ticket)
            _condition.notify_all()
    try:
        yield granted
    finally:
        with _condition:
            _free += granted
            _condition.notify_all()
