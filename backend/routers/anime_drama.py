"""Domain routes for Anime Hub (/api/anime/*) and Short Drama (/api/drama/*)."""

from concurrent.futures import ThreadPoolExecutor
import json
import re
import ssl
import urllib.error
import urllib.request
from urllib.parse import quote, urlencode, urljoin, urlparse

from ..core.config import DATA_DIR, NAS_ROOT
from ..core.http import RequestContext
from ..core.router import Router
from ..services import comics_service, domain, poster_cache
from ..services import iptv_tvbox_service as iptv

router = Router()


# ==================== Anime Hub ====================
@router.get("/api/anime/home")
def anime_home(ctx: RequestContext):
    anime_hub = domain.anime_hub()
    drama_client = domain.drama_client()
    px = (comics_service.load_pica_config().get("proxy") or "").strip()
    src = ctx.q("source", "modu")
    page = int(ctx.q("page", "1") or 1)
    latest = {"items": [], "page": 1, "pagecount": 1}
    trending = []

    def _get_latest():
        return anime_hub.get_latest_anime(DATA_DIR, source_key=src, page=page, proxy_url=px)

    def _get_trending():
        return anime_hub.get_bgm_trending(limit=24, offset=0, proxy_url=px)

    with ThreadPoolExecutor(max_workers=2) as pool:
        fut_latest = pool.submit(_get_latest)
        fut_trend = pool.submit(_get_trending)
        try:
            latest = fut_latest.result(timeout=12)
        except Exception as e:
            latest["error"] = str(e)
        try:
            trending = fut_trend.result(timeout=12) or []
        except Exception:
            trending = []

    userdata = anime_hub.load_userdata(DATA_DIR)
    drama_history = []
    source_history = []
    favorites_count = len(userdata.get("favorites") or [])
    try:
        lib = drama_client.get_library(DATA_DIR)
        drama_history = lib.get("history") or []
        source_history = lib.get("source_history") or []
        favorites_count += len(lib.get("favorites") or []) + len(lib.get("source_favorites") or [])
    except Exception:
        pass
    try:
        favorites_count += len(iptv.favorite_channels() or [])
    except Exception:
        pass

    ctx.send_json({
        "sources": anime_hub.list_sources(DATA_DIR),
        "userdata": userdata,
        "config": anime_hub.load_anime_config(DATA_DIR),
        "latest": latest,
        "trending": trending,
        "drama_history": drama_history,
        "source_history": source_history,
        "favorites_count": favorites_count,
    })


@router.get("/api/anime/trending")
def anime_trending(ctx: RequestContext):
    px = (comics_service.load_pica_config().get("proxy") or "").strip()
    try:
        ctx.send_json({"items": domain.anime_hub().get_bgm_trending(limit=24, offset=0, proxy_url=px)})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/anime/browse")
def anime_browse(ctx: RequestContext):
    px = (comics_service.load_pica_config().get("proxy") or "").strip()
    tag = ctx.q("tag", "")
    sort = ctx.q("sort", "rank")
    page = int(ctx.q("page", "1") or 1)
    try:
        ctx.send_json(domain.anime_hub().get_bgm_browse(tag=tag, sort=sort, page=page, proxy_url=px))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/anime/subject")
def anime_subject(ctx: RequestContext):
    px = (comics_service.load_pica_config().get("proxy") or "").strip()
    sid = int(ctx.q("id", "0") or 0)
    try:
        ctx.send_json(domain.anime_hub().get_bgm_subject(sid, proxy_url=px))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/anime/shop")
def anime_shop(ctx: RequestContext):
    px = (comics_service.load_pica_config().get("proxy") or "").strip()
    force = ctx.q("refresh", "0") == "1"
    try:
        ctx.send_json({"rules": domain.anime_hub().get_kazumi_shop(DATA_DIR, proxy_url=px, force=force)})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/anime/resolve")
def anime_resolve(ctx: RequestContext):
    px = (comics_service.load_pica_config().get("proxy") or "").strip()
    page_u = ctx.q("url", "")
    try:
        ctx.send_json(domain.anime_hub().resolve_episode_url(page_u, proxy_url=px))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/anime/danmaku")
def anime_danmaku(ctx: RequestContext):
    px = (comics_service.load_pica_config().get("proxy") or "").strip()
    title = ctx.q("title", "")
    ep = int(ctx.q("ep", "1") or 1)
    try:
        ctx.send_json(domain.anime_hub().get_danmaku(DATA_DIR, title, ep_num=ep, proxy_url=px))
    except Exception as e:
        ctx.send_json({"source": "加载失败", "count": 0, "comments": [], "error": str(e)})


@router.get("/api/anime/calendar")
def anime_calendar(ctx: RequestContext):
    px = (comics_service.load_pica_config().get("proxy") or "").strip()
    try:
        ctx.send_json({"days": domain.anime_hub().get_bgm_calendar(proxy_url=px)})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/anime/latest")
def anime_latest(ctx: RequestContext):
    px = (comics_service.load_pica_config().get("proxy") or "").strip()
    src = ctx.q("source", "modu")
    page = int(ctx.q("page", "1") or 1)
    try:
        ctx.send_json(domain.anime_hub().get_latest_anime(DATA_DIR, source_key=src, page=page, proxy_url=px))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/anime/search")
def anime_search(ctx: RequestContext):
    px = (comics_service.load_pica_config().get("proxy") or "").strip()
    kw = ctx.q("q", "")
    src = ctx.q("source", "all")
    try:
        ctx.send_json(domain.anime_hub().search_anime(DATA_DIR, kw, source_key=src, proxy_url=px))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/anime/detail")
def anime_detail(ctx: RequestContext):
    px = (comics_service.load_pica_config().get("proxy") or "").strip()
    src = ctx.q("source", "")
    vid = ctx.q("id", "")
    try:
        ctx.send_json(domain.anime_hub().get_anime_detail(DATA_DIR, src, vid, proxy_url=px))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/anime/img")
def anime_img(ctx: RequestContext):
    target_url = ctx.q("url", "").strip()
    parsed_t = urlparse(target_url)
    if parsed_t.scheme not in ("http", "https"):
        ctx.handler.send_error(400)
        return
    px = (comics_service.load_pica_config().get("proxy") or "").strip()
    ref = f"{parsed_t.scheme}://{parsed_t.netloc}/"
    poster_cache.serve_poster(ctx, target_url, referer=ref, proxy_url=px, source="anime", timeout=9)


@router.get("/api/anime/stream")
def anime_stream(ctx: RequestContext):
    h = ctx.handler
    target_url = ctx.q("url", "")
    parsed_t = urlparse(target_url)
    if parsed_t.scheme not in ("http", "https"):
        h.send_error(400)
        return
    px = (comics_service.load_pica_config().get("proxy") or "").strip()
    ssl_ctx = ssl._create_unverified_context()
    modes = ["", px] if px else [""]
    resp = None
    range_hdr = h.headers.get("Range")
    for mpx in modes:
        try:
            handlers = [
                urllib.request.ProxyHandler({"http": mpx, "https": mpx}) if mpx else urllib.request.ProxyHandler({}),
                urllib.request.HTTPSHandler(context=ssl_ctx),
            ]
            hdrs = {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
                "Accept": "*/*",
                "Referer": f"{parsed_t.scheme}://{parsed_t.netloc}/",
            }
            if range_hdr:
                hdrs["Range"] = range_hdr
            req = urllib.request.Request(target_url, headers=hdrs)
            resp = urllib.request.build_opener(*handlers).open(req, timeout=14)
            break
        except Exception:
            resp = None
            continue
    if resp is None:
        h.send_error(502, "Anime stream fetch failed")
        return
    try:
        final_url = resp.geturl() or target_url
        ctype = resp.headers.get("Content-Type", "application/octet-stream")
        is_m3u8 = (".m3u8" in final_url.lower()) or ("mpegurl" in ctype.lower())
        if is_m3u8:
            raw_text = resp.read(2 * 1024 * 1024).decode("utf-8", errors="ignore")
            out_lines = []
            for line in raw_text.splitlines():
                s = line.strip()
                if not s:
                    out_lines.append("")
                elif s.startswith("#"):
                    def _rep(m):
                        abs_u = urljoin(final_url, m.group(1))
                        return f'URI="/api/anime/stream?url={quote(abs_u, safe="")}"'
                    out_lines.append(re.sub(r'URI="([^"]+)"', _rep, s))
                else:
                    abs_u = urljoin(final_url, s)
                    out_lines.append(f"/api/anime/stream?url={quote(abs_u, safe='')}")
            body_bytes = ("\n".join(out_lines) + "\n").encode("utf-8")
            ctx.send_bytes(
                body_bytes,
                "application/vnd.apple.mpegurl; charset=utf-8",
                200,
                extra_headers=[("Cache-Control", "no-store")],
            )
        else:
            status_code = getattr(resp, "status", 200) or 200
            h.send_response(status_code)
            h.send_header("Content-Type", ctype)
            h.send_header("Accept-Ranges", "bytes")
            clen = resp.headers.get("Content-Length")
            if clen:
                h.send_header("Content-Length", clen)
            else:
                h.send_header("Connection", "close")
                h.close_connection = True
            crange = resp.headers.get("Content-Range")
            if crange:
                h.send_header("Content-Range", crange)
            h.send_header("Cache-Control", "public, max-age=3600")
            h.end_headers()
            if h.command != "HEAD":
                while True:
                    chunk = resp.read(131072)
                    if not chunk:
                        break
                    h.wfile.write(chunk)
    except (BrokenPipeError, ConnectionResetError, OSError):
        h.close_connection = True
    finally:
        try:
            resp.close()
        except Exception:
            pass


@router.post("/api/anime/favorite")
def anime_favorite(ctx: RequestContext):
    ctx.send_json(domain.anime_hub().toggle_favorite(DATA_DIR, ctx.read_json()))


@router.post("/api/anime/progress")
def anime_progress(ctx: RequestContext):
    ctx.send_json(domain.anime_hub().save_watch_progress(DATA_DIR, ctx.read_json()))


@router.post("/api/anime/shop/install")
def anime_shop_install(ctx: RequestContext):
    px = (comics_service.load_pica_config().get("proxy") or "").strip()
    body = ctx.read_json()
    try:
        srcs = domain.anime_hub().install_kazumi_rule(DATA_DIR, str(body.get("name") or ""), proxy_url=px)
        ctx.send_json({"ok": True, "sources": srcs})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/anime/config")
def anime_config(ctx: RequestContext):
    cfg = domain.anime_hub().save_anime_config(DATA_DIR, ctx.read_json())
    ctx.send_json({"ok": True, "config": cfg})


@router.post("/api/anime/trace")
def anime_trace(ctx: RequestContext):
    h = ctx.handler
    px = (comics_service.load_pica_config().get("proxy") or "").strip()
    try:
        length = int(h.headers.get("Content-Length", "0"))
    except ValueError:
        length = 0
    if length <= 0 or length > 10 * 1024 * 1024:
        ctx.send_json({"error": "图片大小异常（最大 10MB）"}, 400)
        return
    img_data = h.rfile.read(length)
    if len(img_data) != length:
        ctx.send_json({"error": "上传中断，文件未完整接收"}, 400)
        return
    try:
        results = domain.anime_hub().trace_anime_by_image(
            img_data, h.headers.get("Content-Type", "image/jpeg"), proxy_url=px
        )
        ctx.send_json({"ok": True, "results": results})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/anime/sources")
def anime_sources(ctx: RequestContext):
    anime_hub = domain.anime_hub()
    body = ctx.read_json()
    act = str(body.get("action") or "add")
    try:
        if act == "delete":
            srcs = anime_hub.delete_source(DATA_DIR, str(body.get("key") or ""))
        else:
            srcs = anime_hub.add_source(
                DATA_DIR,
                str(body.get("name") or ""),
                str(body.get("api") or ""),
                bool(body.get("anime_only", False)),
            )
        ctx.send_json({"ok": True, "sources": srcs})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


# ==================== Short Drama ====================
@router.get("/api/drama/status")
def drama_status(ctx: RequestContext):
    ctx.send_json(domain.drama_client().get_status())


@router.get("/api/drama/browse")
def drama_browse(ctx: RequestContext):
    try:
        ctx.send_json(domain.drama_client().browse(
            source=ctx.q("source", "hongguo"),
            category=ctx.q("category", "hot-drama"),
            genre=ctx.q("genre", ""),
            page=int(ctx.q("page", "1") or "1"),
            refresh=ctx.q("refresh", "0") == "1",
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/drama/search")
def drama_search(ctx: RequestContext):
    try:
        ctx.send_json(domain.drama_client().search(
            keyword=ctx.q("q", ""),
            source=ctx.q("source", "all"),
            page=int(ctx.q("page", "1") or "1"),
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/drama/series")
def drama_series(ctx: RequestContext):
    try:
        ctx.send_json(domain.drama_client().get_series(ctx.q("id", "")))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/drama/playinfo")
def drama_playinfo(ctx: RequestContext):
    try:
        ctx.send_json(domain.drama_client().get_playinfo(
            vid=ctx.q("vid", ""),
            sid=ctx.q("sid", ""),
            quality=ctx.q("quality", "auto"),
            fresh=ctx.q("fresh", "0") == "1",
            compat=ctx.q("compat", "0") == "1",
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/drama/prefetch")
def drama_prefetch(ctx: RequestContext):
    ctx.send_json(domain.drama_client().prefetch(
        vid=ctx.q("vid", ""),
        vids=ctx.q("vids", ""),
        sid=ctx.q("sid", ""),
        quality=ctx.q("quality", "auto"),
        compat=ctx.q("compat", "0") == "1",
    ))


@router.get("/api/drama/comments")
def drama_comments(ctx: RequestContext):
    ctx.send_json(domain.drama_client().get_comments(vid=ctx.q("vid", ""), sid=ctx.q("sid", "")))


@router.get("/api/drama/danmaku")
def drama_danmaku(ctx: RequestContext):
    ctx.send_json(domain.drama_client().get_danmaku(vid=ctx.q("vid", ""), sid=ctx.q("sid", "")))


@router.get("/api/drama/library")
def drama_library(ctx: RequestContext):
    try:
        library = domain.drama_client().get_library(DATA_DIR)
    except (ValueError, OSError):
        ctx.send_json({"error": "短剧记录无法读取，请检查 drama_state.json"}, 500)
        return
    ctx.send_json(library)


@router.get("/api/drama/stream")
@router.get("/api/drama/compat")
def drama_stream(ctx: RequestContext):
    h = ctx.handler
    drama_client = domain.drama_client()
    vid = ctx.q("vid", "")
    sid = ctx.q("sid", "")
    quality = ctx.q("quality", "auto")
    try:
        params = {"vid": vid, "sid": sid, "quality": quality}
        if "part" in ctx.qs:
            params["part"] = ctx.qs["part"][0]
        endpoint = ctx.path.rsplit("/", 1)[1]
        up_url = f"{drama_client.DRAMA_API_BASE}/{endpoint}?{urlencode(params)}"
        hdrs = {}
        rng = h.headers.get("Range")
        if rng:
            hdrs["Range"] = rng
        req = urllib.request.Request(up_url, headers=hdrs, method="GET")
        with urllib.request.urlopen(req, timeout=60) as upstream:
            h.send_response(upstream.status)
            h.send_header("Content-Type", upstream.headers.get("Content-Type") or "video/mp4")
            for hname in ("Content-Length", "Content-Range", "Accept-Ranges", "Cache-Control"):
                hv = upstream.headers.get(hname)
                if hv:
                    h.send_header(hname, hv)
            if endpoint == "stream" and not upstream.headers.get("Accept-Ranges"):
                h.send_header("Accept-Ranges", "bytes")
            if upstream.headers.get("Content-Length") is None:
                h.send_header("Connection", "close")
                h.close_connection = True
            h.end_headers()
            if h.command != "HEAD":
                while True:
                    chunk = upstream.read(131072)
                    if not chunk:
                        break
                    h.wfile.write(chunk)
    except (BrokenPipeError, ConnectionResetError):
        pass
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "ignore")
        try:
            ctx.send_json(json.loads(raw), e.code)
        except Exception:
            ctx.send_json({"error": raw[:200] or f"HTTP {e.code}"}, e.code)
    except Exception as e:
        try:
            ctx.send_json({"error": str(e)}, 502)
        except Exception:
            pass


@router.post("/api/drama/favorite")
def drama_favorite(ctx: RequestContext):
    try:
        ctx.send_json(domain.drama_client().toggle_favorite(DATA_DIR, ctx.read_json()))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/drama/history")
def drama_history(ctx: RequestContext):
    try:
        ctx.send_json(domain.drama_client().save_history(DATA_DIR, ctx.read_json()))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/drama/download")
def drama_download(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(domain.drama_client().download_episode_to_nas(
            DATA_DIR,
            NAS_ROOT,
            sid=str(body.get("sid") or ""),
            vid=str(body.get("vid") or ""),
            series_title=str(body.get("title") or ""),
            ep_index=int(body.get("ep_index") or 1),
            quality=str(body.get("quality") or "auto"),
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


def register_routes(target_router: Router) -> Router:
    """Register Anime Hub and Short Drama routes on target_router."""
    target_router.include_router(router)
    return target_router
