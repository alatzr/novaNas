"""Application factory: builds the declarative Router, wires middleware & static serving, and boots ThreadingHTTPServer."""

import os
from http.server import ThreadingHTTPServer

from .core.config import HOST, NAS_ROOT, PORT
from .core.http import NovaNASHandler, prepare_static_gzip, wan_guard_middleware
from .core.router import Router
from .routers import ALL_ROUTERS
from .routers.search import register_routes as register_search_routes
from .services import ai_service, backup_service, clipboard_service


def create_router() -> Router:
    """Build and return the root NovaNAS Router with WAN guard middleware and all domain routers."""
    from .routers.books import register_routes as register_books_routes
    from .routers.camera import register_routes as register_camera_routes
    from .routers.ops import register_routes as register_ops_routes
    from .routers.pet import register_routes as register_pet_routes

    root = Router()
    root.use(wan_guard_middleware)
    for sub in ALL_ROUTERS:
        root.include_router(sub)
    register_search_routes(root)
    register_ops_routes(root)
    register_books_routes(root)
    register_camera_routes(root)
    register_pet_routes(root)
    return root


def create_handler_class(router: Router = None):
    """Create a NovaNASHandler subclass bound to the given router."""
    bound_router = router if router is not None else create_router()

    class BoundNovaNASHandler(NovaNASHandler):
        router = bound_router

    return BoundNovaNASHandler


class _NovaHTTPServer(ThreadingHTTPServer):
    request_queue_size = 128
    allow_reuse_address = True
    daemon_threads = True
    block_on_close = False


def create_server(
    host: str = None,
    port: int = None,
    *,
    router: Router = None,
    start_background: bool = True,
) -> ThreadingHTTPServer:
    """Prepare static gzip cache, ensure NAS_ROOT, optionally start background daemons, and return ThreadingHTTPServer."""
    prepare_static_gzip()
    os.makedirs(NAS_ROOT, exist_ok=True)
    if start_background:
        clipboard_service._start_clipboard_gc_loop()
        ai_service.get_nano_agent().start_cron_daemon()
    handler_cls = create_handler_class(router)
    bind_host = HOST if host is None else host
    bind_port = PORT if port is None else int(port)
    return _NovaHTTPServer((bind_host, bind_port), handler_cls)


def run_server(host: str = None, port: int = None, *, start_background: bool = True):
    """Boot the NovaNAS HTTP server and block until interrupted."""
    server = create_server(host=host, port=port, start_background=start_background)
    if start_background:
        backup_service.start_backup_scheduler()
    bind_host, bind_port = server.server_address[:2]
    print(f"[NovaNAS] Listening on http://{bind_host}:{bind_port} (root: {NAS_ROOT})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
