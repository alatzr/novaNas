"""Memos (incl. public /m/<token> share/SSE/save), Bills, yt-dlp, Hot trends, and Privacy/LAN/Vault routes."""

import io
import json
import mimetypes
import os
import queue as _queue
import re
import secrets
import threading
import time
from urllib.parse import quote

from ..core import db
from ..core.auth import (
    BILLS_UNLOCK_COOKIE,
    BILLS_UNLOCK_TTL,
    change_bills_pin,
    is_bills_default_pin_changed,
    is_bills_unlocked_headers,
    make_bills_unlock_token,
    verify_bills_pin,
)
from ..core.config import CONFIG, DATA_DIR, NAS_ROOT
from ..core.http import RequestContext
from ..core.router import Router
from ..core.storage import safe_nas_path
from ..services import ai_service, comics_service, domain

router = Router()
_public_sse_lock = threading.Lock()
_public_sse_total = 0
_public_sse_by_token = {}
_MAX_PUBLIC_SSE_TOTAL = 32
_MAX_PUBLIC_SSE_PER_TOKEN = 8


def _record_memo_history_and_index(memo: dict, author: str = "owner") -> None:
    if not isinstance(memo, dict) or not memo.get("id"):
        return
    try:
        db.record_memo_revision(
            memo_id=str(memo["id"]),
            rev=int(memo.get("rev") or 1),
            title=str(memo.get("title") or ""),
            content=str(memo.get("content") or ""),
            kind=str(memo.get("kind") or "md"),
            author=author,
        )
    except Exception:
        pass
    try:
        db.upsert_memo_in_search(memo)
    except Exception:
        pass


# ---- Public Shared Memo endpoints (/m/<token>, /m/<token>/stream, /m/<token>/img, /m/<token>/save) ----
@router.get_prefix("/m/", auth="public")
def public_shared_memo_get(ctx: RequestContext):
    h = ctx.handler
    life_tools = domain.life_tools()
    parts = ctx.path.strip("/").split("/")
    tok = parts[1] if len(parts) >= 2 else ""
    try:
        memo = life_tools.get_shared_memo(DATA_DIR, tok)
    except (ValueError, OSError):
        h.send_error(503, "Memo storage unavailable")
        return
    if not memo:
        html_404 = (
            "<!DOCTYPE html><html lang='zh-CN'><meta charset='UTF-8'>"
            "<body style='background:#090b10;color:#f4f1ea;font-family:sans-serif;display:flex;"
            "align-items:center;justify-content:center;min-height:100vh;margin:0;'>"
            "<div style='text-align:center;'><h2 style='color:#d4b483;'>分享链接已失效或不存在</h2>"
            "<p style='opacity:.6;font-size:14px;'>该备忘录可能已被作者撤销分享或超过有效期。</p>"
            "</div></body></html>"
        )
        ctx.send_html(html_404, 404)
        return
    if len(parts) == 3 and parts[2] == "stream":
        global _public_sse_total
        with _public_sse_lock:
            tok_cnt = int(_public_sse_by_token.get(tok) or 0)
            if _public_sse_total >= _MAX_PUBLIC_SSE_TOTAL or tok_cnt >= _MAX_PUBLIC_SSE_PER_TOKEN:
                ctx.send_json({"error": "实时订阅连接数已达上限"}, 429)
                return
            _public_sse_total += 1
            _public_sse_by_token[tok] = tok_cnt + 1
        q = life_tools.subscribe_memo_stream(memo["id"])
        try:
            ctx.start_sse()
            init_ev = {
                "type": "hello",
                "id": memo["id"],
                "rev": int(memo.get("rev") or 0),
                "online": life_tools._memo_online_count(memo["id"]),
                "share_writable": bool(memo.get("share_writable", False)),
            }
            ctx.write_sse_json(init_ev)
            while True:
                try:
                    ev = q.get(timeout=20)
                    ctx.write_sse_json(ev)
                    if ev.get("type") == "revoked":
                        break
                except _queue.Empty:
                    ctx.write_sse_comment("keepalive")
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            life_tools.unsubscribe_memo_stream(memo["id"], q)
            with _public_sse_lock:
                _public_sse_total = max(0, _public_sse_total - 1)
                cur = int(_public_sse_by_token.get(tok) or 0) - 1
                if cur <= 0:
                    _public_sse_by_token.pop(tok, None)
                else:
                    _public_sse_by_token[tok] = cur
        return
    if len(parts) == 3 and parts[2] == "img":
        rel_p = ctx.q("path", "").strip()
        enc_p = quote(rel_p, safe="")
        content_str = str(memo.get("content") or "") + json.dumps(memo.get("canvas") or {}, ensure_ascii=False)
        if not rel_p or (rel_p not in content_str and enc_p not in content_str):
            ctx.send_json({"error": "Forbidden"}, 403)
            return
        try:
            full_p = safe_nas_path(rel_p)
            if not os.path.isfile(full_p):
                ctx.send_json({"error": "Not found"}, 404)
                return
            ctype = mimetypes.guess_type(full_p)[0] or "image/webp"
            with open(full_p, "rb") as f:
                raw = f.read()
            ctx.send_bytes(raw, ctype, 200, extra_headers=[("Cache-Control", "public, max-age=86400")])
        except Exception:
            ctx.send_json({"error": "Not found"}, 404)
        return
    page_html = life_tools.render_shared_memo_html(memo, tok)
    ctx.send_html(page_html, 200)


@router.post_regex(r"^/m/[^/]+/save$", auth="public")
def public_shared_memo_save(ctx: RequestContext):
    parts = ctx.path.strip("/").split("/")
    tok = parts[1] if len(parts) == 3 and parts[2] == "save" else ""
    life_tools = domain.life_tools()
    try:
        body = ctx.read_json()
        res = life_tools.save_shared_memo_edit(DATA_DIR, tok, body)
        try:
            saved_memo = life_tools.get_shared_memo(DATA_DIR, tok)
            if saved_memo:
                author = str(body.get("author") or "shared").strip()[:32] or "shared"
                _record_memo_history_and_index(saved_memo, author=author)
        except Exception:
            pass
        ctx.send_json(res)
    except PermissionError as e:
        ctx.send_json({"error": str(e)}, 403)
    except LookupError as e:
        ctx.send_json({"error": str(e)}, 404)
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


# ---- Authenticated Memos ----
@router.get("/api/memos")
def memos_list(ctx: RequestContext):
    life_tools = domain.life_tools()
    try:
        res = life_tools.list_memos(DATA_DIR)
    except (ValueError, OSError) as exc:
        ctx.send_json({"error": str(exc)}, 503)
        return
    res["share_fast_url"] = (CONFIG.get("fast_wan_url") or "").strip().rstrip("/")
    res["share_wan_url"] = (CONFIG.get("wan_url") or "").strip().rstrip("/")
    res["share_base_url"] = res["share_fast_url"] or res["share_wan_url"]
    ctx.send_json(res)


@router.get("/api/memos/stream")
def memos_stream(ctx: RequestContext):
    life_tools = domain.life_tools()
    mid = ctx.q("id", "").strip()
    if not mid:
        ctx.send_json({"error": "缺少 id"}, 400)
        return
    q = life_tools.subscribe_memo_stream(mid)
    try:
        ctx.start_sse()
        init_ev = {
            "type": "hello",
            "id": mid,
            "online": life_tools._memo_online_count(mid),
        }
        ctx.write_sse_json(init_ev)
        while True:
            try:
                ev = q.get(timeout=20)
                ctx.write_sse_json(ev)
            except _queue.Empty:
                ctx.write_sse_comment("keepalive")
    except (BrokenPipeError, ConnectionResetError, OSError):
        pass
    finally:
        life_tools.unsubscribe_memo_stream(mid, q)


@router.post("/api/memos/save")
def memos_save(ctx: RequestContext):
    life_tools = domain.life_tools()
    try:
        if int(ctx.handler.headers.get("Content-Length", "0")) > 2 * 1024 * 1024:
            ctx.send_json({"error": "单次备忘录保存超过 2 MiB，请拆分文档或白板"}, 413)
            return
        body = ctx.read_json()
        if not isinstance(body, dict) or not body:
            raise ValueError("缺少备忘录内容")
        res = life_tools.save_memo(DATA_DIR, body)
        _record_memo_history_and_index(res.get("memo"), author="owner")
        ctx.send_json({"ok": True, **res})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.get("/api/memos/history")
def memos_history(ctx: RequestContext):
    mid = ctx.q("id", "").strip()
    if not mid:
        ctx.send_json({"error": "缺少备忘录 id"}, 400)
        return
    rev_id_raw = (ctx.q("rev_id", "") or ctx.q("revision_id", "")).strip()
    if rev_id_raw:
        try:
            rev_id = int(rev_id_raw)
        except ValueError:
            ctx.send_json({"error": "无效的版本 ID"}, 400)
            return
        rev = db.get_memo_revision(mid, rev_id)
        if not rev:
            ctx.send_json({"error": "未找到该历史版本"}, 404)
            return
        ctx.send_json({"ok": True, "memo_id": mid, "revision": rev})
        return
    try:
        limit = max(1, min(100, int(ctx.q("limit", "25") or 25)))
    except (TypeError, ValueError):
        limit = 25
    revs = db.list_memo_revisions(mid, limit=limit)
    ctx.send_json({"ok": True, "memo_id": mid, "revisions": revs})


@router.post("/api/memos/restore")
def memos_restore(ctx: RequestContext):
    life_tools = domain.life_tools()
    try:
        body = ctx.read_json()
        mid = str(body.get("id") or "").strip()
        rev_id_raw = body.get("revision_id") if body.get("revision_id") is not None else body.get("rev_id")
        if not mid or rev_id_raw is None:
            ctx.send_json({"error": "缺少 id 或 revision_id"}, 400)
            return
        try:
            rev_id = int(rev_id_raw)
        except (TypeError, ValueError):
            ctx.send_json({"error": "无效的 revision_id"}, 400)
            return
        target_rev = db.get_memo_revision(mid, rev_id)
        if not target_rev:
            ctx.send_json({"error": "未找到该历史版本"}, 404)
            return

        current_memo = None
        try:
            listed = life_tools.list_memos(DATA_DIR)
            for m in listed.get("memos") or []:
                if m.get("id") == mid:
                    current_memo = m
                    break
        except Exception:
            current_memo = None

        if current_memo is not None:
            try:
                db.record_memo_revision(
                    memo_id=mid,
                    rev=int(current_memo.get("rev") or 0),
                    title=str(current_memo.get("title") or ""),
                    content=str(current_memo.get("content") or ""),
                    kind=str(current_memo.get("kind") or "md"),
                    author="pre-restore",
                )
            except Exception:
                pass

        restore_payload = {
            "id": mid,
            "title": target_rev["title"],
            "content": target_rev["content"],
        }
        if current_memo is not None:
            for k in ("folder", "tags", "color", "pinned", "trashed", "kind", "canvas"):
                if k in current_memo:
                    restore_payload[k] = current_memo[k]
        elif target_rev.get("kind"):
            restore_payload["kind"] = "canvas" if target_rev["kind"] == "canvas" else "doc"

        res = life_tools.save_memo(DATA_DIR, restore_payload)
        _record_memo_history_and_index(res.get("memo"), author="restore")
        ctx.send_json({"ok": True, **res})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/memos/action")
def memos_action(ctx: RequestContext):
    life_tools = domain.life_tools()
    body = ctx.read_json()
    try:
        res = life_tools.memo_action(DATA_DIR, body)
        try:
            act = str(body.get("action") or "").strip().lower()
            if act in ("delete", "trash"):
                db.delete_search_doc(str(body.get("id") or ""), "memos")
            elif act == "empty_trash":
                db.sync_search_index(force=True)
            elif res.get("memo"):
                db.upsert_memo_in_search(res.get("memo"))
        except Exception:
            pass
        ctx.send_json({"ok": True, **res})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/memos/folder")
def memos_folder(ctx: RequestContext):
    life_tools = domain.life_tools()
    body = ctx.read_json()
    try:
        res = life_tools.memo_folder_action(DATA_DIR, body)
        ctx.send_json({"ok": True, **res})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/memos/share")
def memos_share(ctx: RequestContext):
    life_tools = domain.life_tools()
    body = ctx.read_json()
    try:
        res = life_tools.memo_share_action(DATA_DIR, body)
        res["share_fast_url"] = (CONFIG.get("fast_wan_url") or "").strip().rstrip("/")
        res["share_wan_url"] = (CONFIG.get("wan_url") or "").strip().rstrip("/")
        res["share_base_url"] = res["share_fast_url"] or res["share_wan_url"]
        ctx.send_json({"ok": True, **res})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/memos/upload-img")
def memos_upload_img(ctx: RequestContext):
    h = ctx.handler
    length = int(h.headers.get("Content-Length", "0") or 0)
    if length <= 0 or length > 30 * 1024 * 1024:
        ctx.send_json({"error": "图片大小需在 30MB 以内"}, 400)
        return
    raw_name = ctx.q("name", "memo.png") or "memo.png"
    raw_bytes = h.rfile.read(length)
    if len(raw_bytes) != length:
        ctx.send_json({"error": "上传中断，文件未完整接收"}, 400)
        return
    try:
        dst_dir = safe_nas_path("/Photos/Memos")
        os.makedirs(dst_dir, exist_ok=True)
        stem = re.sub(r"[^A-Za-z0-9_\u4e00-\u9fa5-]+", "_", os.path.splitext(os.path.basename(raw_name))[0])[:32] or "img"
        ts_tag = time.strftime("%Y%m%d_%H%M%S")
        rand_tag = secrets.token_hex(2)
        saved_name = f"{ts_tag}_{stem}_{rand_tag}.webp"
        saved_abs = os.path.join(dst_dir, saved_name)
        try:
            from PIL import Image, ImageOps
            with Image.open(io.BytesIO(raw_bytes)) as im:
                im = ImageOps.exif_transpose(im)
                if max(im.size) > 1920:
                    s = 1920 / float(max(im.size))
                    im = im.resize((max(1, int(im.width * s)), max(1, int(im.height * s))), Image.Resampling.LANCZOS)
                if im.mode not in ("RGB", "RGBA"):
                    im = im.convert("RGBA" if "A" in im.getbands() else "RGB")
                im.save(saved_abs, format="WEBP", quality=84, method=3)
        except Exception:
            ext = os.path.splitext(raw_name)[1].lower()
            if ext not in (".jpg", ".jpeg", ".png", ".webp", ".gif"):
                ext = ".png"
            saved_name = f"{ts_tag}_{stem}_{rand_tag}{ext}"
            saved_abs = os.path.join(dst_dir, saved_name)
            with open(saved_abs, "wb") as f:
                f.write(raw_bytes)
        rel_path = f"/Photos/Memos/{saved_name}"
        url = f"/api/files/raw?path={quote(rel_path, safe='')}"
        ctx.send_json({"ok": True, "path": rel_path, "url": url, "markdown": f"![{stem}]({url})"})
    except Exception as e:
        ctx.send_json({"error": f"保存插图失败: {e}"}, 500)


@router.post("/api/memos/ai")
def memos_ai(ctx: RequestContext):
    body = ctx.read_json()
    mode = str(body.get("mode") or "summarize").strip().lower()
    title = str(body.get("title") or "").strip()
    content = str(body.get("content") or "").strip()
    if not content and not title:
        ctx.send_json({"error": "备忘录内容为空，请先写一点内容"}, 400)
        return
    prompts = {
        "summarize": "请将下面这篇备忘录提炼成简洁清晰的中文要点总结（使用 Markdown 列表，控制在 200 字以内，不要调用任何工具，直接输出总结内容）：",
        "polish": "请在不改变原意的前提下，帮我润色并重新排版下面这篇备忘录（补充合理的 Markdown 标题/分段/重点加粗，不要调用任何工具，直接输出润色后的完整 Markdown 正文）：",
        "todo": "请从下面这篇备忘录中提取出所有可执行行动项，整理成标准 Markdown 待办清单（每行以 `- [ ] ` 开头，简洁具体，不要调用任何工具，直接输出清单）：",
        "expand": "请顺着下面这篇备忘录的思路与语气，自然续写补充 2-3 段有价值的内容或建议（使用 Markdown，不要调用任何工具，直接输出续写内容）：",
    }
    instr = prompts.get(mode, prompts["summarize"])
    full_prompt = f"{instr}\n\n标题：{title or '无标题'}\n\n正文：\n{content[:4500]}"
    try:
        ai_res = ai_service.get_nano_agent().chat("memo_ai_assistant", full_prompt)
        ctx.send_json({"ok": True, "mode": mode, "result": (ai_res.get("reply") or "").strip()})
    except Exception as e:
        ctx.send_json({"error": f"AI 助手调用失败: {e}"}, 502)


# ---- Bills (Protected by independent PIN lock; default PIN: 0000) ----
def _bills_unlock_cookie_header(max_age: int = BILLS_UNLOCK_TTL) -> str:
    if max_age <= 0:
        return f"{BILLS_UNLOCK_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
    tok = make_bills_unlock_token()
    return f"{BILLS_UNLOCK_COOKIE}={tok}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}"


def _require_bills_unlocked(ctx: RequestContext) -> bool:
    if is_bills_unlocked_headers(ctx.handler.headers):
        return True
    ctx.send_json({"error": "账单已锁定，请先输入密码解锁", "bills_locked": True}, 403)
    return False


@router.get("/api/bills/lock/status")
def bills_lock_status(ctx: RequestContext):
    unlocked = is_bills_unlocked_headers(ctx.handler.headers)
    ctx.send_json({
        "ok": True,
        "locked": not unlocked,
        "unlocked": unlocked,
        "default_pin_changed": is_bills_default_pin_changed(),
    })


@router.post("/api/bills/unlock")
def bills_unlock(ctx: RequestContext):
    body = ctx.read_json()
    pin = str(body.get("password") or "")
    ok, retry_after = verify_bills_pin(pin)
    if retry_after > 0:
        ctx.send_json({"ok": False, "error": f"密码错误次数过多，请 {retry_after} 秒后再试", "retry_after": retry_after}, 429)
        return
    if not ok:
        ctx.send_json({"ok": False, "error": "账单密码错误"}, 401)
        return
    ctx.send_json(
        {"ok": True, "unlocked": True, "default_pin_changed": is_bills_default_pin_changed()},
        200,
        extra_headers=[("Set-Cookie", _bills_unlock_cookie_header())],
    )


@router.post("/api/bills/lock")
def bills_lock(ctx: RequestContext):
    ctx.send_json(
        {"ok": True, "locked": True},
        200,
        extra_headers=[("Set-Cookie", _bills_unlock_cookie_header(0))],
    )


@router.post("/api/bills/password")
def bills_change_password(ctx: RequestContext):
    body = ctx.read_json()
    old_pin = str(body.get("old_password") or "")
    new_pin = str(body.get("new_password") or "")
    try:
        change_bills_pin(old_pin, new_pin)
    except PermissionError as e:
        ctx.send_json({"ok": False, "error": str(e)}, 429)
        return
    except ValueError as e:
        ctx.send_json({"ok": False, "error": str(e)}, 400)
        return
    ctx.send_json(
        {"ok": True, "default_pin_changed": True},
        200,
        extra_headers=[("Set-Cookie", _bills_unlock_cookie_header())],
    )


@router.get("/api/bills")
def bills_summary(ctx: RequestContext):
    if not _require_bills_unlocked(ctx):
        return
    life_tools = domain.life_tools()
    month = ctx.q("month", "")
    ctx.send_json(life_tools.get_bills_summary(DATA_DIR, month=month))


@router.get("/api/bills/export")
def bills_export(ctx: RequestContext):
    if not _require_bills_unlocked(ctx):
        return
    life_tools = domain.life_tools()
    month = ctx.q("month", "")
    csv_txt = life_tools.export_bills_csv(DATA_DIR, month=month).encode("utf-8")
    fname = f"novanas_bills_{month or 'current'}.csv"
    ctx.send_bytes(
        csv_txt,
        "text/csv; charset=utf-8",
        200,
        extra_headers=[("Content-Disposition", f'attachment; filename="{fname}"')],
    )


@router.post("/api/bills/add")
def bills_add(ctx: RequestContext):
    if not _require_bills_unlocked(ctx):
        return
    life_tools = domain.life_tools()
    body = ctx.read_json()
    try:
        items = body.get("items") if isinstance(body.get("items"), list) else [body]
        res = life_tools.add_bill_records(DATA_DIR, items, source="manual")
        try:
            db.invalidate_search_cache()
        except Exception:
            pass
        month = str(body.get("month") or "")
        ctx.send_json({"ok": True, **res, "summary": life_tools.get_bills_summary(DATA_DIR, month=month)})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/bills/ai-parse")
def bills_ai_parse(ctx: RequestContext):
    if not _require_bills_unlocked(ctx):
        return
    life_tools = domain.life_tools()
    body = ctx.read_json()
    txt = str(body.get("text") or "").strip()
    month = str(body.get("month") or "")
    if not txt:
        ctx.send_json({"error": "请输入账单内容"}, 400)
        return
    try:
        cats_str = "、".join(life_tools.BILL_CATEGORIES)
        prompt = (
            f"请帮我将以下账单记录整理并调用 add_bill_records 写入账单统计系统。\n"
            f"分类必须优先从【{cats_str}】中选最精准的一项（买烟酒茶选「烟酒茶」，软件/视频会员选「会员订阅」，"
            f"域名/服务器/API选「数码云服务」，鲜花/礼物选「礼品鲜花」，零食/饮料/咖啡选「零食饮品」，非必要不选「其他」）：\n{txt}"
        )
        ai_res = ai_service.get_nano_agent().chat("bills_quick_session", prompt)
        ctx.send_json({
            "ok": True,
            "reply": ai_res.get("reply") or "",
            "tool_trace": ai_res.get("tool_trace") or [],
            "summary": life_tools.get_bills_summary(DATA_DIR, month=month),
        })
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/bills/update")
def bills_update(ctx: RequestContext):
    if not _require_bills_unlocked(ctx):
        return
    life_tools = domain.life_tools()
    body = ctx.read_json()
    bid = str(body.get("id") or "")
    rec = life_tools.update_bill_record(
        DATA_DIR,
        bid,
        category=body.get("category"),
        note=body.get("note"),
        amount=body.get("amount"),
        date=body.get("date"),
        btype=body.get("type"),
    )
    if not rec:
        ctx.send_json({"error": "账单记录不存在"}, 404)
        return
    try:
        db.invalidate_search_cache()
    except Exception:
        pass
    month = str(body.get("month") or "")
    ctx.send_json({"ok": True, "record": rec, "summary": life_tools.get_bills_summary(DATA_DIR, month=month)})


@router.post("/api/bills/ai-insight")
def bills_ai_insight(ctx: RequestContext):
    if not _require_bills_unlocked(ctx):
        return
    life_tools = domain.life_tools()
    body = ctx.read_json()
    month = str(body.get("month") or "")
    try:
        summary = life_tools.get_bills_summary(DATA_DIR, month=month)
        cats = "、".join(f"{c['category']} ¥{c['amount']}({c['pct']}%)" for c in summary.get("by_category", [])[:8]) or "暂无"
        tops = "；".join(f"{r.get('date')} {r.get('category')} ¥{r.get('amount')} {r.get('note','')}" for r in summary.get("top_expenses", [])[:5]) or "暂无"
        prompt = (
            f"请作为简洁务实的个人财务顾问，分析我 {summary['month']} 的账单并直接给出中文点评（不要调用任何工具，控制在 180 字以内）：\n"
            f"- 今日支出：¥{summary['today']['expense']}（{summary['today']['count']} 笔）；本周支出：¥{summary['week']['expense']}\n"
            f"- 本月总支出：¥{summary['total_expense']}（日均 ¥{summary['daily_avg']}），收入：¥{summary['total_income']}，预算 ¥{summary['budget']}（已用 {summary['budget_pct']}%，日均可花 ¥{summary['daily_allowance']}）\n"
            f"- 分类占比：{cats}\n"
            f"- 单笔大额 Top5：{tops}\n"
            f"请用 3 条要点输出：1）消费结构亮点/警报；2）最容易省钱的 1-2 个高频小项；3）本月剩余天数的具体控预算建议。"
        )
        ai_res = ai_service.get_nano_agent().chat("bills_insight_session", prompt)
        ctx.send_json({"ok": True, "reply": ai_res.get("reply") or ""})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.post("/api/bills/delete")
def bills_delete(ctx: RequestContext):
    if not _require_bills_unlocked(ctx):
        return
    life_tools = domain.life_tools()
    body = ctx.read_json()
    bid = str(body.get("id") or "").strip()
    deleted = life_tools.delete_bill_record(DATA_DIR, bid)
    month = str(body.get("month") or "")
    summary = life_tools.get_bills_summary(DATA_DIR, month=month)
    if not deleted:
        ctx.send_json({"error": "未找到该笔账单记录，可能已被删除", "deleted": False, "summary": summary}, 404)
        return
    try:
        db.invalidate_search_cache()
    except Exception:
        pass
    ctx.send_json({"ok": True, "deleted": True, "summary": summary})


@router.post("/api/bills/budget")
def bills_budget(ctx: RequestContext):
    if not _require_bills_unlocked(ctx):
        return
    life_tools = domain.life_tools()
    body = ctx.read_json()
    try:
        life_tools.update_bill_budget(DATA_DIR, float(body.get("budget") or 0))
        month = str(body.get("month") or "")
        ctx.send_json({"ok": True, "summary": life_tools.get_bills_summary(DATA_DIR, month=month)})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


# ---- yt-dlp ----
@router.get("/api/ytdlp/tasks")
def ytdlp_tasks(ctx: RequestContext):
    fun_features = domain.fun_features()
    ctx.send_json({
        "tasks": fun_features.list_ytdlp_tasks(),
        "cookies": fun_features.get_ytdlp_cookies_info(DATA_DIR),
    })


@router.post("/api/ytdlp/cookies")
def ytdlp_cookies(ctx: RequestContext):
    fun_features = domain.fun_features()
    body = ctx.read_json()
    info = fun_features.save_ytdlp_cookies(DATA_DIR, str(body.get("cookies") or ""))
    ctx.send_json({"ok": True, "cookies": info})


@router.post("/api/ytdlp/download")
def ytdlp_download(ctx: RequestContext):
    fun_features = domain.fun_features()
    body = ctx.read_json()
    try:
        default_px = (comics_service.load_pica_config().get("proxy") or "").strip()
        px = default_px if body.get("use_proxy") else ""
        task = fun_features.start_ytdlp_download(
            NAS_ROOT,
            str(body.get("url") or ""),
            mode=str(body.get("mode") or "video"),
            proxy_url=px,
            base_dir=DATA_DIR,
            default_proxy=default_px,
        )
        ctx.send_json({"ok": True, "task": task, "tasks": fun_features.list_ytdlp_tasks()})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


# ---- Hot Trends & Privacy / LAN / Speedtest / Vault ----
@router.get("/api/hot")
def hot_trends(ctx: RequestContext):
    life_tools = domain.life_tools()
    src = ctx.q("source", "bilibili")
    reg = ctx.q("region", "zh")
    force = ctx.q("force", "0") in ("1", "true", "yes")
    try:
        ctx.send_json(life_tools.get_hot_trends(src, force=force, region=reg))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 502)


@router.get("/api/privacy/lan")
def privacy_lan(ctx: RequestContext):
    life_tools = domain.life_tools()
    force = ctx.q("force", "0") in ("1", "true", "yes")
    try:
        ctx.send_json(life_tools.scan_lan_devices(DATA_DIR, force=force))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 500)


@router.post("/api/privacy/lan/label")
def privacy_lan_label(ctx: RequestContext):
    life_tools = domain.life_tools()
    body = ctx.read_json()
    try:
        life_tools.save_known_device_label(
            DATA_DIR,
            str(body.get("ip") or ""),
            str(body.get("label") or ""),
            bool(body.get("trusted", True)),
        )
        ctx.send_json({"ok": True, "lan": life_tools.scan_lan_devices(DATA_DIR, force=False)})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.get("/api/privacy/speedtest/down")
def privacy_speedtest_down(ctx: RequestContext):
    h = ctx.handler
    try:
        mb = min(16, max(1, int(ctx.q("mb", "6"))))
    except Exception:
        mb = 6
    total_bytes = mb * 1024 * 1024
    h.send_response(200)
    h.send_header("Content-Type", "application/octet-stream")
    h.send_header("Content-Length", str(total_bytes))
    h.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
    h.end_headers()
    if h.command == "HEAD":
        return
    chunk = b"\x55\xaa" * (128 * 1024)
    rem = total_bytes
    try:
        while rem > 0:
            n = min(len(chunk), rem)
            h.wfile.write(chunk[:n])
            rem -= n
    except (BrokenPipeError, ConnectionResetError):
        pass


@router.post("/api/privacy/speedtest/up")
def privacy_speedtest_up(ctx: RequestContext):
    h = ctx.handler
    t0 = time.time()
    try:
        clen = int(h.headers.get("Content-Length") or "0")
    except Exception:
        clen = 0
    rem = min(clen, 32 * 1024 * 1024)
    got = 0
    while rem > 0:
        buf = h.rfile.read(min(262144, rem))
        if not buf:
            break
        got += len(buf)
        rem -= len(buf)
    elapsed_ms = max(1.0, (time.time() - t0) * 1000.0)
    ctx.send_json({"ok": True, "bytes": got, "elapsed_ms": round(elapsed_ms, 1)})


@router.get("/api/privacy/vault/status")
def privacy_vault_status(ctx: RequestContext):
    ctx.send_json(domain.life_tools().get_vault_status(DATA_DIR))


@router.post("/api/privacy/vault/init")
def privacy_vault_init(ctx: RequestContext):
    body = ctx.read_json()
    try:
        ctx.send_json(domain.life_tools().init_vault(DATA_DIR, str(body.get("master") or "")))
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/privacy/vault/unlock")
def privacy_vault_unlock(ctx: RequestContext):
    body = ctx.read_json()
    try:
        entries = domain.life_tools().unlock_vault(DATA_DIR, str(body.get("master") or ""))
        ctx.send_json({"ok": True, "entries": entries})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 403)


@router.post("/api/privacy/vault/save")
def privacy_vault_save(ctx: RequestContext):
    body = ctx.read_json()
    try:
        entries = domain.life_tools().save_vault_entry(
            DATA_DIR, str(body.get("master") or ""), body.get("entry") or {}
        )
        ctx.send_json({"ok": True, "entries": entries})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)


@router.post("/api/privacy/vault/delete")
def privacy_vault_delete(ctx: RequestContext):
    body = ctx.read_json()
    try:
        entries = domain.life_tools().delete_vault_entry(
            DATA_DIR, str(body.get("master") or ""), str(body.get("id") or "")
        )
        ctx.send_json({"ok": True, "entries": entries})
    except Exception as e:
        ctx.send_json({"error": str(e)}, 400)
