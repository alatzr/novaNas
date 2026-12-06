"""Cross-device ephemeral clipboard notes storage, SSE state, and GC loop."""

import os
import threading
import time

from ..core.config import CLIPBOARD_DIR, CLIPBOARD_TTL, NOTES_PATH
from ..core.storage import load_json_file, save_json_file

_notes_lock = threading.RLock()
_notes_cond = threading.Condition(_notes_lock)
_notes_version = time.time_ns() // 1_000_000
_notes_stream_clients = 0


def get_notes_version() -> int:
    return _notes_version


def get_stream_clients() -> int:
    return _notes_stream_clients


def adjust_stream_clients(delta: int) -> int:
    global _notes_stream_clients
    with _notes_lock:
        _notes_stream_clients += delta
        return _notes_stream_clients


def _bump_notes_version_locked() -> int:
    global _notes_version
    _notes_version += 1
    _notes_cond.notify_all()
    return _notes_version


def _delete_clipboard_file(stored_name: str):
    if not stored_name:
        return
    fp = os.path.realpath(os.path.join(CLIPBOARD_DIR, os.path.basename(stored_name)))
    root = os.path.realpath(CLIPBOARD_DIR)
    if fp.startswith(root + os.sep) and os.path.isfile(fp):
        try:
            os.remove(fp)
        except OSError:
            pass


def _store_notes_locked(previous, notes):
    kept = notes[:50]
    save_json_file(NOTES_PATH, kept)
    active_files = {n.get("stored_name") for n in kept}
    for old in previous:
        name = old.get("stored_name")
        if name and name not in active_files:
            _delete_clipboard_file(name)
    return kept, _bump_notes_version_locked()


def append_clipboard_note(note):
    with _notes_lock:
        notes = cleanup_expired_notes()
        return _store_notes_locked(notes, [note, *notes])


def cleanup_expired_notes() -> list:
    now = int(time.time())
    os.makedirs(CLIPBOARD_DIR, exist_ok=True)
    with _notes_lock:
        notes = load_json_file(NOTES_PATH, [])
        kept = []
        changed = False
        active_files = set()
        for n in notes:
            created = int(n.get("created") or 0)
            expires_at = int(n.get("expires_at") or (created + CLIPBOARD_TTL))
            if created and now >= expires_at:
                changed = True
                continue
            n["expires_at"] = expires_at
            if n.get("stored_name"):
                active_files.add(os.path.basename(n["stored_name"]))
            kept.append(n)
        if changed:
            kept, _ = _store_notes_locked(notes, kept)
        # Sweep any orphaned files in clipboard_tmp older than 24h
        try:
            for fn in os.listdir(CLIPBOARD_DIR):
                fp = os.path.join(CLIPBOARD_DIR, fn)
                if os.path.isfile(fp) and fn not in active_files:
                    try:
                        if now - int(os.path.getmtime(fp)) >= CLIPBOARD_TTL:
                            os.remove(fp)
                    except OSError:
                        pass
        except OSError:
            pass
        return kept


def _start_clipboard_gc_loop():
    def _worker():
        while True:
            try:
                cleanup_expired_notes()
            except Exception:
                pass
            time.sleep(1800)

    threading.Thread(target=_worker, daemon=True).start()
