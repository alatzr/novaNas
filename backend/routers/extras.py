"""Aggregator router for domain sub-routers split out of legacy extras.py."""

from ..core.router import Router
from . import anime_drama, fitness, fun_archive, image_studio, iptv

SUB_ROUTERS = (
    anime_drama,
    iptv,
    fun_archive,
    fitness,
    image_studio,
)


def register_routes(target_router: Router) -> Router:
    """Register all 5 extra domain sub-routers onto target_router."""
    for sub in SUB_ROUTERS:
        sub.register_routes(target_router)
    return target_router


router = register_routes(Router())
