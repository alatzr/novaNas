"""Desktop PC remote control / RDP bridge, Wake-on-LAN, and built-in Mihomo Proxy routes."""

from ..core.config import DATA_DIR
from ..core.http import RequestContext
from ..core.router import Router
from ..core.telemetry import get_lan_ip
from ..services import comics_service, domain

router = Router()


# ---- PC Remote Control & HTML5 RDP ----
@router.get("/pc-desktop", auth="custom")
@router.get("/pc-desktop/", auth="custom")
def pc_desktop_page(ctx: RequestContext):
    if not ctx.handler._is_authenticated():
        ctx.send_redirect("/")
        return
    ctx.handler._serve_static("pc-desktop.html")


@router.get("/api/pc/rdp/ws", auth="session")
def pc_rdp_ws(ctx: RequestContext):
    ctx.handler._proxy_pc_rdp_ws(ctx.raw_query)


@router.post("/api/pc/checkin", auth="public")
def pc_checkin(ctx: RequestContext):
    h = ctx.handler
    if h._is_wan_request():
        ctx.send_json({"error": "Forbidden"}, 403)
        return
    peer_ip = (h.client_address[0] or "").strip()
    if peer_ip.startswith("::ffff:"):
        peer_ip = peer_ip[7:]
    life_tools = domain.life_tools()
    try:
        body = ctx.read_json()
    except Exception:
        body = {}
    reported_ip = peer_ip if life_tools._is_lan_ipv4(peer_ip) else str(body.get("ip") or "").strip()
    if not (life_tools._is_lan_ipv4(peer_ip) or peer_ip in ("127.0.0.1", "::1")):
        ctx.send_json({"error": "LAN only"}, 403)
        return
    tok = (h.headers.get("X-Agent-Token") or "").strip()
    try:
        res = life_tools.update_pc_host_from_checkin(
            DATA_DIR,
            reported_ip,
            tok,
            mac=str(body.get("mac") or ""),
            port=int(body.get("port") or 0),
        )
        ctx.send_json(res)
    except PermissionError as e:
        ctx.send_json({"error": str(e)}, 401)
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.get("/api/pc/status")
def pc_status(ctx: RequestContext):
    ctx.send_json(domain.life_tools().get_pc_status(DATA_DIR))


@router.post("/api/pc/action")
def pc_action(ctx: RequestContext):
    body = ctx.read_json()
    try:
        res = domain.life_tools().pc_remote_action(
            DATA_DIR,
            str(body.get("type") or ""),
            body.get("params") or body,
            lan_ip=get_lan_ip(),
        )
        ctx.send_json(res)
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/pc/rdp/mint")
def pc_rdp_mint(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(domain.life_tools().mint_pc_rdp_token(DATA_DIR, body))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/pc/cast/ticket")
def pc_cast_ticket(ctx: RequestContext):
    try:
        ctx.send_json(domain.life_tools().mint_pc_cast_ticket(DATA_DIR))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


# ---- Wake-on-LAN ----
@router.get("/api/wol/devices")
def wol_devices_get(ctx: RequestContext):
    ctx.send_json({"devices": domain.fun_features().list_wol_devices(DATA_DIR)})


@router.post("/api/wol/devices")
def wol_devices_mutate(ctx: RequestContext):
    fun_features = domain.fun_features()
    body = ctx.read_json()
    act = str(body.get("action") or "add")
    try:
        if act == "delete":
            devs = fun_features.delete_wol_device(DATA_DIR, str(body.get("id") or ""))
        else:
            devs = fun_features.save_wol_device(
                DATA_DIR,
                str(body.get("name") or ""),
                str(body.get("mac") or ""),
                str(body.get("broadcast") or "255.255.255.255"),
            )
        ctx.send_json({"ok": True, "devices": devs})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/wol/wake")
def wol_wake(ctx: RequestContext):
    fun_features = domain.fun_features()
    body = ctx.read_json()
    try:
        res = fun_features.wake_wol_device(
            DATA_DIR,
            dev_id=str(body.get("id") or ""),
            mac=str(body.get("mac") or ""),
            lan_ip=get_lan_ip(),
        )
        ctx.send_json(res)
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


# ---- Built-in Mihomo Proxy Center ----
@router.get("/api/proxy/status")
def proxy_status(ctx: RequestContext):
    proxy_manager = domain.proxy_manager()
    cfg = comics_service.load_pica_config()
    ctx.send_json(proxy_manager.get_status(DATA_DIR, nas_proxy=cfg.get("proxy", "")))


@router.post("/api/proxy/service")
def proxy_service(ctx: RequestContext):
    proxy_manager = domain.proxy_manager()
    body = ctx.read_json()
    try:
        cfg = comics_service.load_pica_config()
        res = proxy_manager.control_service(
            DATA_DIR, str(body.get("action") or ""), nas_proxy=cfg.get("proxy", "")
        )
        ctx.send_json({"ok": True, **res})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/proxy/mode")
def proxy_mode(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(domain.proxy_manager().set_mode(DATA_DIR, str(body.get("mode") or "")))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/proxy/select")
def proxy_select(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(
            domain.proxy_manager().select_node(
                DATA_DIR, str(body.get("group") or ""), str(body.get("node") or "")
            )
        )
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/proxy/test")
def proxy_test(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(domain.proxy_manager().test_group_delay(DATA_DIR, str(body.get("group") or "")))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/proxy/sub")
def proxy_sub(ctx: RequestContext):
    proxy_manager = domain.proxy_manager()
    body = ctx.read_json()
    try:
        cfg = comics_service.load_pica_config()
        res = proxy_manager.update_subscription(
            DATA_DIR,
            url=str(body.get("url") or ""),
            name=str(body.get("name") or ""),
            nas_proxy=cfg.get("proxy", ""),
        )
        ctx.send_json({"ok": True, **res})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/proxy/use_builtin")
def proxy_use_builtin(ctx: RequestContext):
    proxy_manager = domain.proxy_manager()
    body = ctx.read_json()
    enable = bool(body.get("enable", True))
    meta = proxy_manager.load_meta(DATA_DIR)
    port = int(meta.get("mixed_port") or 7890)
    proxy_val = f"http://127.0.0.1:{port}" if enable else ""
    cfg = comics_service.load_pica_config()
    cfg["proxy"] = proxy_val
    comics_service.save_pica_config(cfg)
    with comics_service._jm_lock:
        comics_service._jm_client_cache["client"] = None
        comics_service._jm_client_cache["proxy"] = None
    ctx.send_json({"ok": True, "proxy": proxy_val, "nas_using_builtin": enable})
