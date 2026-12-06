"""Domain routes for Anime Hub, Short Drama & Sources, Retro Games, Fitness, and Image Studio."""

import json
import os
import re
import ssl
import urllib.error
import urllib.request
from urllib.parse import quote, unquote, urlencode, urljoin, urlparse

from ..core.config import DATA_DIR, NAS_ROOT
from ..core.http import RequestContext
from ..core.router import Router
from ..core.storage import safe_nas_path, staged_upload
from ..services import ai_service, comics_service, domain
from ..services import iptv_tvbox_service as iptv

router = Router()


# ==================== Anime Hub ====================
@router.get("/api/anime/home")
def anime_home(ctx: RequestContext):
    anime_hub = domain.anime_hub()
    px = (comics_service.load_pica_config().get("proxy") or "").strip()
    src = ctx.q("source", "modu")
    page = int(ctx.q("page", "1") or 1)
    latest = {"items": [], "page": 1, "pagecount": 1}
    try:
        latest = anime_hub.get_latest_anime(DATA_DIR, source_key=src, page=page, proxy_url=px)
    except Exception as e:
        latest["error"] = str(e)
    ctx.send_json({
        "sources": anime_hub.list_sources(DATA_DIR),
        "userdata": anime_hub.load_userdata(DATA_DIR),
        "config": anime_hub.load_anime_config(DATA_DIR),
        "latest": latest,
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
    h = ctx.handler
    target_url = ctx.q("url", "")
    parsed_t = urlparse(target_url)
    if parsed_t.scheme not in ("http", "https"):
        h.send_error(400)
        return
    px = (comics_service.load_pica_config().get("proxy") or "").strip()
    ssl_ctx = ssl._create_unverified_context()
    modes = [px, ""] if px else [""]
    data = None
    ctype = "image/jpeg"
    for mpx in modes:
        try:
            handlers = [
                urllib.request.ProxyHandler({"http": mpx, "https": mpx}) if mpx else urllib.request.ProxyHandler({}),
                urllib.request.HTTPSHandler(context=ssl_ctx),
            ]
            req = urllib.request.Request(
                target_url,
                headers={"User-Agent": "Mozilla/5.0", "Referer": f"{parsed_t.scheme}://{parsed_t.netloc}/"},
            )
            with urllib.request.build_opener(*handlers).open(req, timeout=8) as r:
                ctype = r.headers.get("Content-Type", "image/jpeg")
                data = r.read(4 * 1024 * 1024)
                break
        except Exception:
            continue
    if not data:
        h.send_error(404)
        return
    ctx.send_bytes(data, ctype, 200, extra_headers=[("Cache-Control", "public, max-age=86400")])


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
    except (BrokenPipeError, ConnectionResetError):
        pass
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


# ==================== Short Drama & Sources ====================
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
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/drama/prefetch")
def drama_prefetch(ctx: RequestContext):
    ctx.send_json(domain.drama_client().prefetch(
        vid=ctx.q("vid", ""),
        sid=ctx.q("sid", ""),
        quality=ctx.q("quality", "auto"),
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
                for hname in ("Content-Length", "Content-Range", "Accept-Ranges"):
                    hv = up.headers.get(hname)
                    if hv:
                        h.send_header(hname, hv)
                if not up.headers.get("Accept-Ranges"):
                    h.send_header("Accept-Ranges", "bytes")
                h.end_headers()
                if h.command != "HEAD":
                    while True:
                        chunk = up.read(131072)
                        if not chunk:
                            break
                        h.wfile.write(chunk.translate(drama_client.BEABOX_MP4_DECODE) if decode_shift else chunk)
    except (BrokenPipeError, ConnectionResetError):
        pass
    except Exception as e:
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


# ==================== Retro Games (EmulatorJS) ====================
@router.get("/api/games/list")
def games_list(ctx: RequestContext):
    fun_features = domain.fun_features()
    force = ctx.q("refresh", "0") == "1"
    meta = fun_features.load_games_meta(NAS_ROOT)
    ctx.send_json({
        "games": fun_features.scan_games(NAS_ROOT, force_refresh=force),
        "settings": meta.get("settings", {}),
        "ejs_cache": fun_features.get_ejs_cache_stats(NAS_ROOT),
        "cores": fun_features.CORE_LABELS,
    })


@router.get("/api/games/saves")
def games_saves(ctx: RequestContext):
    gid = ctx.q("id", "")
    ctx.send_json({"saves": domain.fun_features().list_game_saves(NAS_ROOT, gid)})


@router.get("/api/games/save")
def games_save_get(ctx: RequestContext):
    gid = ctx.q("id", "")
    slot = ctx.q("slot", "1")
    sp = domain.fun_features().get_game_save_path(NAS_ROOT, gid, slot, for_read=True)
    if not os.path.isfile(sp):
        ctx.handler.send_error(404)
        return
    with open(sp, "rb") as f:
        raw = f.read()
    ctx.send_bytes(raw, "application/octet-stream", 200, extra_headers=[("Cache-Control", "no-store")])


@router.post("/api/games/save")
def games_save_post(ctx: RequestContext):
    h = ctx.handler
    fun_features = domain.fun_features()
    gid = ctx.q("id", "")
    slot = ctx.q("slot", "1")
    try:
        length = int(h.headers.get("Content-Length", "0"))
    except ValueError:
        length = 0
    if length <= 0 or length > 48 * 1024 * 1024:
        ctx.send_json({"error": "存档大小异常（最大 48MB）"}, 400)
        return
    try:
        sp = fun_features.get_game_save_path(NAS_ROOT, gid, slot, for_read=False)
        with staged_upload(h.rfile, length, os.path.dirname(sp)) as tmp:
            os.replace(tmp, sp)
        ctx.send_json({"ok": True, "size": length, "slot": slot, "mtime": int(os.path.getmtime(sp))})
    except (EOFError, ValueError) as e:
        ctx.send_json({"error": str(e)}, 400)
    except OSError as e:
        ctx.send_json({"error": str(e)}, 500)


@router.get("/api/games/save_thumb")
def games_save_thumb_get(ctx: RequestContext):
    gid = ctx.q("id", "")
    slot = ctx.q("slot", "1")
    tp = domain.fun_features().get_game_save_thumb_path(NAS_ROOT, gid, slot)
    if not os.path.isfile(tp):
        ctx.handler.send_error(404)
        return
    with open(tp, "rb") as f:
        raw = f.read()
    ctype = (
        "image/webp" if (raw[:4] == b"RIFF" and raw[8:12] == b"WEBP")
        else ("image/png" if raw[:8] == b"\x89PNG\r\n\x1a\n" else "image/jpeg")
    )
    ctx.send_bytes(raw, ctype, 200, extra_headers=[("Cache-Control", "public, max-age=60")])


@router.post("/api/games/save_thumb")
def games_save_thumb_post(ctx: RequestContext):
    h = ctx.handler
    gid = ctx.q("id", "")
    slot = ctx.q("slot", "1")
    try:
        length = int(h.headers.get("Content-Length", "0"))
    except ValueError:
        length = 0
    if length <= 0 or length > 2 * 1024 * 1024:
        ctx.send_json({"error": "截图大小异常"}, 400)
        return
    try:
        tp = domain.fun_features().get_game_save_thumb_path(NAS_ROOT, gid, slot)
        with staged_upload(h.rfile, length, os.path.dirname(tp)) as tmp:
            os.replace(tmp, tp)
        ctx.send_json({"ok": True, "size": length})
    except (EOFError, ValueError) as e:
        ctx.send_json({"error": str(e)}, 400)
    except OSError as e:
        ctx.send_json({"error": str(e)}, 500)


@router.post("/api/games/save_delete")
def games_save_delete(ctx: RequestContext):
    fun_features = domain.fun_features()
    body = ctx.read_json()
    gid = str(body.get("id") or "")
    slot = str(body.get("slot") or "1")
    removed = fun_features.delete_game_save(NAS_ROOT, gid, slot)
    ctx.send_json({"ok": True, "removed": removed, "saves": fun_features.list_game_saves(NAS_ROOT, gid)})


@router.post("/api/games/meta")
def games_meta(ctx: RequestContext):
    try:
        ctx.send_json(domain.fun_features().update_game_meta(NAS_ROOT, ctx.read_json()))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/games/cover")
def games_cover(ctx: RequestContext):
    h = ctx.handler
    gid = ctx.q("id", "")
    try:
        length = int(h.headers.get("Content-Length", "0"))
    except ValueError:
        length = 0
    if length <= 0 or length > 8 * 1024 * 1024:
        ctx.send_json({"error": "封面图片大小异常（最大 8MB）"}, 400)
        return
    data = h.rfile.read(length)
    if len(data) != length:
        ctx.send_json({"error": "上传中断，文件未完整接收"}, 400)
        return
    try:
        cover_url = domain.fun_features().save_game_cover(
            NAS_ROOT, gid, data, h.headers.get("Content-Type", "")
        )
        ctx.send_json({"ok": True, "cover": cover_url})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/games/delete")
def games_delete(ctx: RequestContext):
    fun_features = domain.fun_features()
    body = ctx.read_json()
    try:
        ids = body.get("ids")
        del_saves = bool(body.get("delete_saves", True))
        if isinstance(ids, list) and ids:
            res = fun_features.delete_games_batch(NAS_ROOT, ids, delete_saves=del_saves)
        else:
            res = fun_features.delete_game(
                NAS_ROOT,
                str(body.get("id") or ""),
                delete_saves=del_saves,
            )
        ctx.send_json(res)
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/games/upload")
def games_upload(ctx: RequestContext):
    h = ctx.handler
    fun_features = domain.fun_features()
    raw_name = ctx.q("name", "")
    req_folder = ctx.q("folder", "auto")
    fname = os.path.basename(raw_name.strip())
    if not fname or fname in (".", ".."):
        ctx.send_json({"error": "文件名无效"}, 400)
        return
    try:
        length = int(h.headers.get("Content-Length", "-1"))
    except ValueError:
        length = -1
    if length <= 0:
        ctx.send_json({"error": "缺少 Content-Length 或文件为空"}, 400)
        return
    try:
        sub = fun_features.resolve_upload_folder(fname, req_folder)
        target_dir = os.path.join(NAS_ROOT, "Games", sub) if sub else os.path.join(NAS_ROOT, "Games")
        os.makedirs(target_dir, exist_ok=True)
        dst = os.path.join(target_dir, fname)
        with staged_upload(h.rfile, length, target_dir) as tmp:
            os.replace(tmp, dst)
        fun_features.invalidate_games_cache()
        rel = "/" + os.path.relpath(dst, NAS_ROOT).replace("\\", "/")
        ctx.send_json({"ok": True, "path": rel, "folder": sub or "Games", "size": length})
    except EOFError as e:
        ctx.send_json({"error": str(e)}, 400)
    except Exception as e:
        ctx.send_json({"error": str(e)}, 500)


@router.get_prefix("/api/games/ejs/")
def games_ejs_asset(ctx: RequestContext):
    h = ctx.handler
    rel_asset = unquote(ctx.path[len("/api/games/ejs/"):])
    try:
        proxy_url = (comics_service.load_pica_config().get("proxy") or "").strip()
        fp, ctype, hit = domain.fun_features().fetch_ejs_asset(NAS_ROOT, rel_asset, proxy_url=proxy_url)
        fsize = os.path.getsize(fp)
        h.send_response(200)
        h.send_header("Content-Type", ctype)
        h.send_header("Content-Length", str(fsize))
        h.send_header("Cache-Control", "public, max-age=2592000")
        h.send_header("X-EJS-Cache", "HIT" if hit else "MISS")
        h.end_headers()
        if h.command == "HEAD":
            return
        with open(fp, "rb") as f:
            while True:
                chunk = f.read(131072)
                if not chunk:
                    break
                h.wfile.write(chunk)
    except ValueError as e:
        ctx.send_json({"error": str(e)}, 400)
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/games/ejs/clear")
def games_ejs_clear(ctx: RequestContext):
    stats = domain.fun_features().clear_ejs_cache(NAS_ROOT)
    ctx.send_json({"ok": True, "ejs_cache": stats})


# ==================== Fitness Manager ====================
@router.get("/api/fitness/dashboard")
def fitness_dashboard(ctx: RequestContext):
    d = ctx.q("date", "")
    res = domain.fitness_manager().get_dashboard(DATA_DIR, d)
    crons = ai_service.get_nano_agent().list_crons()
    res["reminders"] = {
        "daily_check": any(c.get("name") == "健身饮食晚间提醒" and c.get("enabled") for c in crons),
        "weekly_review": any(c.get("name") == "健身与饮食每周复盘" and c.get("enabled") for c in crons),
    }
    ctx.send_json(res)


@router.get("/api/fitness/export")
def fitness_export(ctx: RequestContext):
    fm = domain.fitness_manager()
    csv_txt = fm.export_csv(DATA_DIR).encode("utf-8")
    fname = f"novanas_fitness_{fm.today_str()}.csv"
    ctx.send_bytes(
        csv_txt,
        "text/csv; charset=utf-8",
        200,
        extra_headers=[("Content-Disposition", f'attachment; filename="{fname}"')],
    )


@router.post("/api/fitness/profile")
def fitness_profile(ctx: RequestContext):
    try:
        dash = domain.fitness_manager().update_profile(DATA_DIR, ctx.read_json())
        ctx.send_json({"ok": True, "dashboard": dash})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/fitness/meal")
def fitness_meal(ctx: RequestContext):
    fm = domain.fitness_manager()
    body = ctx.read_json()
    act = str(body.get("action") or "add")
    d = str(body.get("date") or "")
    try:
        if act == "delete":
            ctx.send_json(fm.delete_meal(DATA_DIR, d, str(body.get("id") or "")))
        elif act == "update":
            ctx.send_json(fm.update_meal(DATA_DIR, d, str(body.get("id") or ""), body))
        elif act == "copy_yesterday":
            ctx.send_json(fm.copy_yesterday_meal(DATA_DIR, d, str(body.get("meal_type") or "")))
        elif act == "save_food":
            ctx.send_json(fm.save_custom_food(DATA_DIR, body.get("food") or body))
        elif act == "delete_food":
            ctx.send_json(fm.delete_custom_food(DATA_DIR, str(body.get("id") or "")))
        else:
            items = body.get("items") if isinstance(body.get("items"), list) else [body]
            ctx.send_json(fm.add_meals(DATA_DIR, d, items, source=str(body.get("source") or "manual")))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/fitness/fasting")
def fitness_fasting(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(domain.fitness_manager().update_fasting(
            DATA_DIR,
            action=str(body.get("action") or "start"),
            plan_hours=int(body.get("plan_hours") or 16),
            date_str=str(body.get("date") or ""),
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/fitness/schedule")
def fitness_schedule(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(domain.fitness_manager().update_week_schedule(
            DATA_DIR,
            body.get("schedule") if isinstance(body.get("schedule"), dict) else {},
            date_str=str(body.get("date") or ""),
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/fitness/ai-plan")
def fitness_ai_plan(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(domain.fitness_manager().ai_generate_home_plan(
            ai_service.get_nano_agent(),
            DATA_DIR,
            equipment=str(body.get("equipment") or "徒手+瑜伽垫"),
            minutes=int(body.get("minutes") or 25),
            focus=str(body.get("focus") or "全身减脂塑形"),
            note=str(body.get("note") or ""),
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/fitness/workout")
def fitness_workout(ctx: RequestContext):
    fm = domain.fitness_manager()
    body = ctx.read_json()
    act = str(body.get("action") or "save")
    d = str(body.get("date") or "")
    try:
        if act == "delete":
            ctx.send_json(fm.delete_workout(DATA_DIR, d, str(body.get("id") or "")))
        elif act == "save_template":
            ctx.send_json(fm.save_workout_template(DATA_DIR, body.get("plan") or body))
        elif act == "delete_template":
            ctx.send_json(fm.delete_workout_template(DATA_DIR, str(body.get("id") or "")))
        else:
            wk = body.get("workout") if isinstance(body.get("workout"), dict) else body
            ctx.send_json(fm.save_workout(DATA_DIR, d, wk, source=str(body.get("source") or "manual")))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/fitness/body")
def fitness_body(ctx: RequestContext):
    fm = domain.fitness_manager()
    body = ctx.read_json()
    act = str(body.get("action") or "body")
    d = str(body.get("date") or "")
    try:
        if act == "water":
            ctx.send_json(fm.update_water(DATA_DIR, d, delta_ml=int(body.get("delta_ml") or 0), set_ml=body.get("set_ml")))
        else:
            ctx.send_json(fm.log_body_metric(DATA_DIR, d, body))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/fitness/ai-parse")
def fitness_ai_parse(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(domain.fitness_manager().ai_parse_entry(
            ai_service.get_nano_agent(),
            DATA_DIR,
            text=str(body.get("text") or ""),
            image_data_url=str(body.get("image") or ""),
            hint=str(body.get("hint") or "auto"),
            date_str=str(body.get("date") or ""),
            auto_save=bool(body.get("auto_save", False)),
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/fitness/ai-suggest")
def fitness_ai_suggest(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(domain.fitness_manager().ai_suggest_next_meal(
            ai_service.get_nano_agent(), DATA_DIR, date_str=str(body.get("date") or "")
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/fitness/ai-review")
def fitness_ai_review(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(domain.fitness_manager().ai_weekly_review(
            ai_service.get_nano_agent(), DATA_DIR, days=int(body.get("days") or 7)
        ))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/fitness/reminders")
def fitness_reminders(ctx: RequestContext):
    body = ctx.read_json()
    kind = str(body.get("kind") or "")
    enabled = bool(body.get("enabled", True))
    ag = ai_service.get_nano_agent()
    meta = {
        "daily_check": ("健身饮食晚间提醒", "21:00", "调用 fitness_summary 检查我今天的饮食热量、蛋白质缺口、喝水量和居家训练打卡情况，用 3 句话温柔提醒我今晚还需要补什么，并通过 notify_user 通知我。"),
        "weekly_review": ("健身与饮食每周复盘", "20:30", "请先确认今天是否为周日（用 shell date +%u，7 为周日；非周日则静默回复跳过）。若为周日，调用 fitness_summary(days=7) 生成本周居家健身与饮食复盘（含亮点、小问题和下周3条行动），并推送给我。"),
    }
    if kind not in meta:
        ctx.send_json({"error": "未知提醒类型"}, 400)
        return
    name, dtime, prompt = meta[kind]
    crons = ag.list_crons()
    existing = next((c for c in crons if c.get("name") == name), None)
    if existing:
        ag.toggle_cron(existing["id"], enabled)
    elif enabled:
        ag.add_cron(name=name, prompt=prompt, daily_time=dtime, enabled=True)
    crons = ag.list_crons()
    ctx.send_json({
        "ok": True,
        "reminders": {
            "daily_check": any(c.get("name") == "健身饮食晚间提醒" and c.get("enabled") for c in crons),
            "weekly_review": any(c.get("name") == "健身与饮食每周复盘" and c.get("enabled") for c in crons),
        },
    })


# ==================== Image Studio ====================
@router.get("/api/imgstudio/caps")
def imgstudio_caps(ctx: RequestContext):
    ctx.send_json(domain.image_studio().get_capabilities())


@router.get("/api/imgstudio/file")
def imgstudio_file(ctx: RequestContext):
    h = ctx.handler
    iid = ctx.q("id", "")
    thumb = ctx.q("thumb", "0") in ("1", "true", "yes")
    download = ctx.q("download", "0") in ("1", "true", "yes")
    try:
        fpath, mime, fname = domain.image_studio().resolve_file_for_serving(DATA_DIR, iid, thumb=thumb)
        fsize = os.path.getsize(fpath)
        h.send_response(200)
        h.send_header("Content-Type", mime)
        h.send_header("Content-Length", str(fsize))
        h.send_header("Cache-Control", "private, max-age=3600")
        if download:
            safe_ascii = re.sub(r"[^\x20-\x7e]", "_", fname).replace('"', "_") or "image"
            h.send_header(
                "Content-Disposition",
                f'attachment; filename="{safe_ascii}"; filename*=UTF-8\'\'{quote(fname)}',
            )
        h.end_headers()
        if h.command != "HEAD":
            with open(fpath, "rb") as f:
                while True:
                    chunk = f.read(256 * 1024)
                    if not chunk:
                        break
                    h.wfile.write(chunk)
    except FileNotFoundError as e:
        ctx.send_json({"error": str(e)}, 404)
    except (BrokenPipeError, ConnectionResetError):
        pass
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/imgstudio/upload")
def imgstudio_upload(ctx: RequestContext):
    h = ctx.handler
    image_studio = domain.image_studio()
    ctype = (h.headers.get("Content-Type") or "").lower()
    if "application/json" in ctype:
        body = ctx.read_json()
        nas_rel = str(body.get("nas_path") or "").strip()
        if not nas_rel:
            ctx.send_json({"error": "缺少 nas_path"}, 400)
            return
        try:
            full = safe_nas_path(nas_rel)
            item = image_studio.import_from_nas(DATA_DIR, full)
            ctx.send_json({"ok": True, "item": item})
        except Exception as e:
            ctx.send_json({"error": str(e)}, 400)
        return
    length = int(h.headers.get("Content-Length", "0") or 0)
    if length <= 0:
        ctx.send_json({"error": "上传文件为空"}, 400)
        return
    if length > 120 * 1024 * 1024:
        ctx.send_json({"error": "单文件超过 120MB 限制"}, 413)
        return
    orig_name = ctx.q("name", "upload.png") or "upload.png"
    sdir = image_studio._studio_dir(DATA_DIR)
    try:
        with staged_upload(h.rfile, length, sdir) as tmp_path:
            item = image_studio._register_file(DATA_DIR, tmp_path, orig_name, role="input")
        ctx.send_json({"ok": True, "item": item})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/imgstudio/process")
def imgstudio_process(ctx: RequestContext):
    body = ctx.read_json()
    action = str(body.get("action") or "")
    ids = body.get("ids") if isinstance(body.get("ids"), list) else []
    opts = body.get("options") if isinstance(body.get("options"), dict) else {}
    try:
        res = domain.image_studio().dispatch_process(
            DATA_DIR, action, [str(x) for x in ids], opts, safe_nas_path_fn=safe_nas_path
        )
        ctx.send_json(res)
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)
