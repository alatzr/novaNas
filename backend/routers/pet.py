"""Smart Pet Hub HTTP routes (/api/pets/*) for CATLINK Feeder & PetGravity Water Fountain 2S."""

from ..core.http import RequestContext
from ..core.router import Router
from ..services import pet_service

router = Router()


@router.get("/api/pets/overview")
def pets_overview(ctx: RequestContext):
    force = ctx.q("force", "0") in ("1", "true", "yes")
    try:
        ctx.send_json(pet_service.get_pets_overview(force=force))
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 500)


@router.get("/api/pets/config")
def pets_config(ctx: RequestContext):
    ctx.send_json({"ok": True, "config": pet_service.get_public_config()})


@router.post("/api/pets/catlink/config")
def pets_catlink_config(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ov = pet_service.save_catlink_config(
            phone=str(body.get("phone") or ""),
            password=str(body.get("password") or ""),
            phone_iac=str(body.get("phone_iac") or "86"),
            region=str(body.get("region") or "global"),
            default_portions=int(body.get("default_portions") or 1),
        )
        ctx.send_json({"ok": True, "overview": ov})
    except ValueError as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 400)
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 400)


@router.post("/api/pets/catlink/feed")
def pets_catlink_feed(ctx: RequestContext):
    body = ctx.read_json()
    try:
        res = pet_service.trigger_catlink_feed(
            device_id=str(body.get("device_id") or ""),
            portions=int(body.get("portions") or 1),
        )
        ctx.send_json(res)
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 400)


@router.post("/api/pets/catlink/control")
def pets_catlink_control(ctx: RequestContext):
    body = ctx.read_json()
    try:
        res = pet_service.control_catlink_feeder(
            action=str(body.get("action") or ""),
            value=body.get("value"),
            device_id=str(body.get("device_id") or ""),
        )
        ctx.send_json(res)
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 400)


@router.post("/api/pets/catlink/disconnect")
def pets_catlink_disconnect(ctx: RequestContext):
    ov = pet_service.disconnect_catlink()
    ctx.send_json({"ok": True, "overview": ov})


@router.post("/api/pets/petgravity/config")
def pets_petgravity_config(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ov = pet_service.save_petgravity_config(
            gateway_mac=body.get("gateway_mac", ""),
            gateway_ip=body.get("gateway_ip", ""),
            fountain_mac=body.get("fountain_mac", ""),
            fountain_model=body.get("fountain_model", ""),
            token=body.get("token", ""),
        )
        ctx.send_json({"ok": True, "overview": ov})
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 400)


@router.post("/api/pets/petgravity/sms")
def pets_petgravity_sms(ctx: RequestContext):
    body = ctx.read_json()
    try:
        res = pet_service.send_petgravity_sms(str(body.get("phone") or ""))
        ctx.send_json(res)
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 400)


@router.post("/api/pets/petgravity/login")
def pets_petgravity_login(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ov = pet_service.login_petgravity_sms(
            phone=str(body.get("phone") or ""),
            code=str(body.get("code") or ""),
        )
        ctx.send_json({"ok": True, "overview": ov})
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 400)


@router.post("/api/pets/petgravity/setting")
def pets_petgravity_setting(ctx: RequestContext):
    body = ctx.read_json()
    try:
        res = pet_service.update_petgravity_setting(body)
        ctx.send_json(res)
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 400)


@router.post("/api/pets/petgravity/water-out")
def pets_petgravity_water_out(ctx: RequestContext):
    body = ctx.read_json()
    try:
        vol_raw = body.get("volume")
        vol = int(vol_raw) if vol_raw is not None and str(vol_raw).strip() != "" else None
        res = pet_service.trigger_petgravity_water_out(
            mode=str(body.get("mode") or "pour"),
            volume=vol,
        )
        ctx.send_json(res)
    except Exception as exc:
        ctx.send_json({"ok": False, "error": str(exc)}, 400)


@router.post("/api/pets/petgravity/disconnect")
def pets_petgravity_disconnect(ctx: RequestContext):
    ov = pet_service.disconnect_petgravity()
    ctx.send_json({"ok": True, "overview": ov})


def register_routes(root: Router) -> None:
    root.include_router(router)
