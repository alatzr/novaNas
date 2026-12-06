"""Domain routers package for NovaNAS backend."""

from . import (
    ai,
    auth,
    comics,
    extras,
    files,
    media,
    memos_life,
    music,
    pc_proxy,
    rootctl,
    system,
)

ALL_ROUTERS = (
    auth.router,
    system.router,
    files.router,
    media.router,
    music.router,
    memos_life.router,
    pc_proxy.router,
    ai.router,
    rootctl.router,
    comics.router,
    extras.router,
)

__all__ = [
    "auth",
    "system",
    "files",
    "media",
    "music",
    "memos_life",
    "pc_proxy",
    "ai",
    "rootctl",
    "comics",
    "extras",
    "ALL_ROUTERS",
]
