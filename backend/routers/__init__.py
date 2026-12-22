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
    psv,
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
    psv.router,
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
    "psv",
    "ai",
    "rootctl",
    "comics",
    "extras",
    "ALL_ROUTERS",
]
