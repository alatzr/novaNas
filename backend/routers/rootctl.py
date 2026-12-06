"""Root hardware control & AdGuard Home gateway routes (/api/rootctl/*)."""

from ..core.config import _rootctl_req
from ..core.http import RequestContext
from ..core.router import Router
from ..core.telemetry import get_lan_ip

router = Router()


@router.get("/api/rootctl/status")
def rootctl_status(ctx: RequestContext):
    try:
        data = _rootctl_req("/status")
        data["lan_ip"] = get_lan_ip()
        ctx.send_json(data)
    except Exception as e:
        ctx.send_json({"root_active": False, "error": str(e), "lan_ip": get_lan_ip()})


@router.post("/api/rootctl/battery")
@router.post("/api/rootctl/cpu")
@router.post("/api/rootctl/service")
@router.post("/api/rootctl/reboot")
@router.post("/api/rootctl/gateway")
@router.post("/api/rootctl/adguard")
def rootctl_action(ctx: RequestContext):
    body = ctx.read_json()
    sub = ctx.path[len("/api/rootctl"):]
    try:
        res = _rootctl_req(sub, body)
        if isinstance(res.get("status"), dict):
            res["status"]["lan_ip"] = get_lan_ip()
        ctx.send_json(res)
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)
