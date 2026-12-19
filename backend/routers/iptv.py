"""Domain routes for Live/IPTV & Cross-Media Favorites and External Video Sources (/api/media/favorites, /api/sources/*)."""

from urllib.parse import urlparse

from ..core.config import DATA_DIR
from ..core.http import RequestContext
from ..core.router import Router
from ..services import comics_service, domain
from ..services import iptv_tvbox_service as iptv

router = Router()


@router.get("/api/media/favorites")
@router.get("/api/sources/favorites")
def media_and_sources_favorites_get(ctx: RequestContext):
    drama_client = domain.drama_client()
    try:
        library = drama_client.get_library(DATA_DIR)
        data = {"sources": library["source_favorites"]}
        if ctx.path == "/api/media/favorites":
            anime_hub = domain.anime_hub()
            data.update(
                vod=anime_hub.load_userdata(DATA_DIR)["favorites"],
                drama=library["favorites"],
                live=iptv.favorite_channels(),
            )
        ctx.send_json(data)
    except (ValueError, OSError):
        ctx.send_json({"error": "收藏夹读取失败，请重试并检查收藏记录"}, 500)


@router.post("/api/sources/favorites")
def sources_favorites_post(ctx: RequestContext):
    try:
        ctx.send_json(domain.drama_client().set_source_favorite(DATA_DIR, ctx.read_json()))
    except (ValueError, TypeError):
        ctx.send_json({"error": "收藏记录或请求格式无效"}, 400)
    except OSError:
        ctx.send_json({"error": "收藏夹保存失败"}, 500)


@router.get("/api/sources/list")
def sources_list(ctx: RequestContext):
    try:
        ctx.send_json(domain.drama_client().sources_list(ctx.q("extended", "1") != "0"))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/sources/categories")
def sources_categories(ctx: RequestContext):
    try:
        ctx.send_json(domain.drama_client().sources_categories(ctx.q("source", "")))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/sources/catalog")
def sources_catalog(ctx: RequestContext):
    try:
        ctx.send_json(domain.drama_client().sources_catalog(
            source=ctx.q("source", ""),
            category=ctx.q("category", ""),
            page=int(ctx.q("page", "1") or "1"),
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/sources/search")
def sources_search(ctx: RequestContext):
    try:
        ctx.send_json(domain.drama_client().sources_search(
            source=ctx.q("source", ""),
            keyword=ctx.q("q", ""),
            page=int(ctx.q("page", "1") or "1"),
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/sources/detail")
def sources_detail(ctx: RequestContext):
    try:
        ctx.send_json(domain.drama_client().sources_detail(
            source=ctx.q("source", ""),
            source_id=ctx.q("id", ""),
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/sources/img")
def sources_img(ctx: RequestContext):
    h = ctx.handler
    drama_client = domain.drama_client()
    target = ctx.q("url", "").strip()
    ref = ctx.q("referer", "").strip()
    px = (comics_service.load_pica_config().get("proxy") or "http://127.0.0.1:7890").strip()
    hdrs = {
        "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36",
        "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    }
    try:
        image_host = urlparse(target).hostname or ""
        if image_host == "doubanio.com" or image_host.endswith(".doubanio.com"):
            hdrs["Referer"] = "https://movie.douban.com/"
        elif ref:
            hdrs["Referer"] = ref
        with drama_client.open_upstream_with_fallback(target, hdrs, proxy_url=px, timeout=12) as up:
            limit = 4 * 1024 * 1024
            data = up.read(limit + 1)
            if len(data) > limit:
                raise ValueError("封面超过大小限制")
            ct = up.headers.get("Content-Type") or "image/jpeg"
            if ctx.q("source", "") == "beabox":
                data, ct = drama_client.decode_beabox_cover(data)
            ctx.send_bytes(data, ct, 200, extra_headers=[("Cache-Control", "public, max-age=86400")])
    except (BrokenPipeError, ConnectionResetError):
        pass
    except Exception:
        h.send_response(404)
        h.send_header("Content-Length", "0")
        h.send_header("Cache-Control", "no-store")
        h.end_headers()


@router.get("/api/sources/stream")
def sources_stream(ctx: RequestContext):
    h = ctx.handler
    drama_client = domain.drama_client()
    source = ctx.q("source", "")
    target = ctx.q("url", "").strip()
    ref = ctx.q("referer", "").strip()
    ua = ctx.q("ua", "").strip() or "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36"
    ck = ctx.q("cookie", "").strip()
    px = (comics_service.load_pica_config().get("proxy") or "http://127.0.0.1:7890").strip()
    hdrs = {"User-Agent": ua, "Accept": "*/*"}
    if ref:
        hdrs["Referer"] = ref
    if ck:
        hdrs["Cookie"] = ck
    rng = h.headers.get("Range")
    if rng:
        hdrs["Range"] = rng
    try:
        with drama_client.open_upstream_with_fallback(target, hdrs, proxy_url=px, timeout=22) as up:
            ct = (up.headers.get("Content-Type") or "").lower()
            final_url = up.geturl() or target
            is_m3u8 = (
                ".m3u8" in final_url.lower()
                or "mpegurl" in ct
                or "vnd.apple" in ct
            )
            if is_m3u8:
                raw = up.read(2 * 1024 * 1024).decode("utf-8", "ignore")
                shifted = drama_client.beabox_shifted_mp4_urls(raw, final_url, hdrs, px) if source == "beabox" else ()
                rewritten = drama_client.rewrite_m3u8_for_sources(
                    raw, final_url, referer=ref, ua=ua, cookie=ck, source=source, shifted_urls=shifted
                ).encode("utf-8")
                ctx.send_bytes(
                    rewritten,
                    "application/vnd.apple.mpegurl; charset=utf-8",
                    200,
                    extra_headers=[("Cache-Control", "no-store")],
                )
            else:
                decode_shift = source == "beabox" and ctx.qs.get("beabox_shift") == ["1"]
                h.send_response(up.status)
                h.send_header("Content-Type", up.headers.get("Content-Type") or "application/octet-stream")
                has_clen = False
                for hname in ("Content-Length", "Content-Range", "Accept-Ranges"):
                    hv = up.headers.get(hname)
                    if hv:
                        if hname == "Content-Length":
                            has_clen = True
                        h.send_header(hname, hv)
                if not up.headers.get("Accept-Ranges"):
                    h.send_header("Accept-Ranges", "bytes")
                if not has_clen:
                    h.send_header("Connection", "close")
                    h.close_connection = True
                h.end_headers()
                headers_sent = True
                if h.command != "HEAD":
                    while True:
                        chunk = up.read(131072)
                        if not chunk:
                            break
                        h.wfile.write(chunk.translate(drama_client.BEABOX_MP4_DECODE) if decode_shift else chunk)
    except (BrokenPipeError, ConnectionResetError, OSError):
        h.close_connection = True
    except Exception as e:
        if 'headers_sent' in locals() and headers_sent:
            h.close_connection = True
        else:
            try:
                ctx.send_json({"error": str(e)}, 502)
            except Exception:
                pass


@router.post("/api/sources/resolve")
def sources_resolve(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(domain.drama_client().sources_resolve(
            source=str(body.get("source") or ""),
            drama_id=str(body.get("dramaId") or ""),
            chapter=body.get("chapter") or {},
            index=int(body.get("index") or 0),
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


def register_routes(target_router: Router) -> Router:
    """Register IPTV/media favorites and external video sources routes on target_router."""
    target_router.include_router(router)
    return target_router
