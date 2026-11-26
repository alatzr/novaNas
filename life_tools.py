#!/usr/bin/env python3
"""
NovaNAS Life Tools:
1. 账单统计系统 (Bills & AI Auto-Bookkeeping)
2. 全网热榜聚合 (Hot Trends: B站/微博/抖音/百度/头条/GitHub/HN)
3. 网络与隐私中心 (LAN Scanner / Speedtest / AES-256-GCM Password Vault + 2FA TOTP)
"""

import base64
import csv
import datetime
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import socket
import struct
import subprocess
import threading
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

# ============================================================
# 1. 账单统计系统 (Bills)
# ============================================================

BILL_CATEGORIES = [
    "餐饮", "交通", "购物", "娱乐", "居住", "会员订阅", "医疗", "社交", "其他",
    "工资", "兼职", "理财", "退款",
]

_bills_lock = threading.Lock()


def _bills_path(base_dir: str) -> str:
    return os.path.join(base_dir, "bills_data.json")


def _load_bills(base_dir: str) -> dict:
    p = _bills_path(base_dir)
    if os.path.isfile(p):
        try:
            with open(p, "r", encoding="utf-8") as f:
                d = json.load(f)
            if isinstance(d, dict):
                d.setdefault("budget", 3000.0)
                d.setdefault("records", [])
                return d
        except Exception:
            pass
    return {"budget": 3000.0, "records": []}


def _save_bills(base_dir: str, data: dict) -> None:
    p = _bills_path(base_dir)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp, p)
    try:
        os.chmod(p, 0o600)
    except OSError:
        pass


def _norm_date(s: str) -> str:
    s = (s or "").strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
        return s
    m = re.search(r"(\d{4})[./-](\d{1,2})[./-](\d{1,2})", s)
    if m:
        return f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    return datetime.date.today().strftime("%Y-%m-%d")


def add_bill_records(base_dir: str, items: list, source: str = "manual") -> dict:
    if not isinstance(items, list) or not items:
        raise ValueError("账单记录列表不能为空")
    added = []
    now_ts = int(time.time())
    with _bills_lock:
        data = _load_bills(base_dir)
        recs = data.get("records", [])
        for raw in items:
            if not isinstance(raw, dict):
                continue
            try:
                amt = round(abs(float(raw.get("amount", 0))), 2)
            except (TypeError, ValueError):
                continue
            if amt <= 0:
                continue
            btype = str(raw.get("type") or "expense").strip().lower()
            if btype in ("收入", "in", "income", "+"):
                btype = "income"
            else:
                btype = "expense"
            cat = str(raw.get("category") or ("工资" if btype == "income" else "其他")).strip()[:20]
            if not cat:
                cat = "工资" if btype == "income" else "其他"
            note = str(raw.get("note") or raw.get("merchant") or raw.get("title") or "").strip()[:120]
            date_str = _norm_date(str(raw.get("date") or ""))
            rec = {
                "id": f"b_{now_ts}_{secrets.token_hex(3)}",
                "date": date_str,
                "type": btype,
                "amount": amt,
                "category": cat,
                "note": note,
                "source": source,
                "created": now_ts,
            }
            recs.append(rec)
            added.append(rec)
        if not added:
            raise ValueError("未解析到有效金额 (>0) 的账单记录")
        recs.sort(key=lambda r: (r.get("date", ""), r.get("created", 0)), reverse=True)
        data["records"] = recs
        _save_bills(base_dir, data)
    return {"added": added, "count": len(added)}


def delete_bill_record(base_dir: str, bill_id: str) -> bool:
    bid = (bill_id or "").strip()
    if not bid:
        return False
    with _bills_lock:
        data = _load_bills(base_dir)
        before = len(data["records"])
        data["records"] = [r for r in data["records"] if r.get("id") != bid]
        if len(data["records"]) != before:
            _save_bills(base_dir, data)
            return True
    return False


def update_bill_budget(base_dir: str, budget: float) -> float:
    b = round(max(0.0, float(budget)), 2)
    with _bills_lock:
        data = _load_bills(base_dir)
        data["budget"] = b
        _save_bills(base_dir, data)
    return b


def get_bills_summary(base_dir: str, month: str = "") -> dict:
    with _bills_lock:
        data = _load_bills(base_dir)
    all_recs = data.get("records", [])
    budget = float(data.get("budget") or 3000.0)

    cur_month = datetime.date.today().strftime("%Y-%m")
    months_set = {cur_month}
    for r in all_recs:
        d = str(r.get("date") or "")
        if len(d) >= 7:
            months_set.add(d[:7])
    available_months = sorted(months_set, reverse=True)

    target_month = (month or "").strip()
    if target_month != "all" and not re.fullmatch(r"\d{4}-\d{2}", target_month):
        target_month = cur_month

    if target_month == "all":
        recs = list(all_recs)
    else:
        recs = [r for r in all_recs if str(r.get("date") or "").startswith(target_month)]

    total_expense = 0.0
    total_income = 0.0
    cat_map = {}
    daily_map = {}

    for r in recs:
        amt = float(r.get("amount") or 0)
        tp = r.get("type") or "expense"
        day = str(r.get("date") or "")
        if tp == "income":
            total_income += amt
            dm = daily_map.setdefault(day, {"day": day, "expense": 0.0, "income": 0.0})
            dm["income"] = round(dm["income"] + amt, 2)
        else:
            total_expense += amt
            cat = r.get("category") or "其他"
            cm = cat_map.setdefault(cat, {"category": cat, "amount": 0.0, "count": 0})
            cm["amount"] = round(cm["amount"] + amt, 2)
            cm["count"] += 1
            dm = daily_map.setdefault(day, {"day": day, "expense": 0.0, "income": 0.0})
            dm["expense"] = round(dm["expense"] + amt, 2)

    total_expense = round(total_expense, 2)
    total_income = round(total_income, 2)
    by_category = sorted(cat_map.values(), key=lambda x: x["amount"], reverse=True)
    for c in by_category:
        c["pct"] = round((c["amount"] / total_expense * 100.0), 1) if total_expense > 0 else 0.0

    daily_trend = sorted(daily_map.values(), key=lambda x: x["day"])[-14:]
    budget_pct = round((total_expense / budget * 100.0), 1) if budget > 0 else 0.0

    return {
        "month": target_month,
        "available_months": available_months,
        "budget": budget,
        "budget_pct": budget_pct,
        "total_expense": total_expense,
        "total_income": total_income,
        "net": round(total_income - total_expense, 2),
        "count": len(recs),
        "by_category": by_category,
        "daily_trend": daily_trend,
        "records": recs[:300],
        "categories": BILL_CATEGORIES,
    }


def export_bills_csv(base_dir: str, month: str = "") -> str:
    summary = get_bills_summary(base_dir, month)
    buf = io.StringIO()
    buf.write("\ufeff")
    w = csv.writer(buf)
    w.writerow(["日期", "类型", "分类", "金额", "备注", "来源"])
    for r in summary["records"]:
        w.writerow([
            r.get("date", ""),
            "收入" if r.get("type") == "income" else "支出",
            r.get("category", ""),
            f"{float(r.get('amount') or 0):.2f}",
            r.get("note", ""),
            "AI自动记账" if r.get("source") == "ai" else "手动",
        ])
    return buf.getvalue()


# ============================================================
# 2. 全网热榜聚合 (Hot Trends)
# ============================================================

HOT_SOURCES = [
    {"id": "game", "name": "游戏资讯", "icon": "🎮"},
    {"id": "tech_ai", "name": "科技 AI", "icon": "🤖"},
    {"id": "bilibili", "name": "B站热门", "icon": "📺"},
    {"id": "weibo", "name": "微博热搜", "icon": "🔥"},
    {"id": "douyin", "name": "抖音热榜", "icon": "🎵"},
    {"id": "baidu", "name": "百度热搜", "icon": "🔍"},
    {"id": "toutiao", "name": "今日头条", "icon": "📰"},
    {"id": "github", "name": "GitHub 热门", "icon": "💻"},
    {"id": "hn", "name": "Hacker News", "icon": "🟠"},
]

_hot_cache = {}
_hot_lock = threading.Lock()
HOT_TTL = 300


def _http_get_json(url: str, headers: dict = None, timeout: int = 10):
    hdrs = {
        "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
        "Accept": "application/json, text/plain, */*",
    }
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, headers=hdrs)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8", "ignore"))


def _fmt_hot_num(n) -> str:
    try:
        v = int(float(n))
    except Exception:
        return str(n or "")
    if v >= 100000000:
        return f"{v / 100000000:.1f}亿"
    if v >= 10000:
        return f"{v / 10000:.1f}万"
    return str(v)


def _fetch_hot_source(src: str) -> list:
    items = []
    if src == "game":
        # 聚合：游研社 + 机核 GCORES
        try:
            y = _http_get_json("https://www.yystv.cn/home/get_home_docs_by_page?page=0")
            for v in (y.get("data") or [])[:12]:
                title = (v.get("title") or "").strip()
                if not title:
                    continue
                items.append({
                    "rank": len(items) + 1,
                    "title": title,
                    "url": f"https://www.yystv.cn/p/{v.get('id', '')}",
                    "hot": v.get("author") or "游研社",
                    "tag": "游研社",
                    "desc": "",
                })
        except Exception:
            pass
        try:
            g = _http_get_json("https://www.gcores.com/gapi/v1/articles?page[limit]=14&sort=-published-at")
            for v in (g.get("data") or [])[:14]:
                attr = v.get("attributes") or {}
                title = (attr.get("title") or "").strip()
                if not title:
                    continue
                likes = attr.get("likes-count") or 0
                items.append({
                    "rank": len(items) + 1,
                    "title": title,
                    "url": f"https://www.gcores.com/articles/{v.get('id', '')}",
                    "hot": f"♥ {likes}" if likes else "机核",
                    "tag": "机核",
                    "desc": (attr.get("desc") or "").strip()[:80],
                })
        except Exception:
            pass
        return items
    if src == "tech_ai":
        import xml.etree.ElementTree as ET
        # 聚合：IT之家 + 36氪 + 少数派（AI/大模型/芯片关键词自动打 AI 标签）
        ai_kw = re.compile(r"AI|大模型|LLM|GPT|Claude|Gemini|DeepSeek|OpenAI|英伟达|NVIDIA|算力|机器人|芯片|智能体|Agent|模型|人工智能", re.I)
        def _parse_rss(rss_url: str, source_tag: str, limit: int = 12):
            req = urllib.request.Request(rss_url, headers={"User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/124.0"})
            xml_txt = urllib.request.urlopen(req, timeout=10).read().decode("utf-8", "ignore")
            root = ET.fromstring(xml_txt)
            out = []
            for el in root.findall(".//item")[:limit]:
                t = (el.findtext("title") or "").strip()
                lnk = (el.findtext("link") or "").strip()
                if not t:
                    continue
                is_ai = bool(ai_kw.search(t))
                out.append({
                    "title": t,
                    "url": lnk,
                    "hot": "AI 热点" if is_ai else source_tag,
                    "tag": "AI" if is_ai else source_tag,
                    "desc": "",
                    "_ai": 1 if is_ai else 0,
                })
            return out
        raw = []
        for rss_u, stag, lim in [
            ("https://www.ithome.com/rss/", "IT之家", 14),
            ("https://36kr.com/feed", "36氪", 10),
        ]:
            try:
                raw.extend(_parse_rss(rss_u, stag, lim))
            except Exception:
                pass
        try:
            sp = _http_get_json("https://sspai.com/api/v1/article/index/page/get?limit=8&offset=0")
            for v in (sp.get("data") or [])[:8]:
                t = (v.get("title") or "").strip()
                if not t:
                    continue
                is_ai = bool(ai_kw.search(t))
                raw.append({
                    "title": t,
                    "url": f"https://sspai.com/post/{v.get('id', '')}",
                    "hot": f"♥ {v.get('like_count', 0)}" if v.get("like_count") else "少数派",
                    "tag": "AI" if is_ai else "少数派",
                    "desc": "",
                    "_ai": 1 if is_ai else 0,
                })
        except Exception:
            pass
        # Put AI news first, then general tech news
        raw.sort(key=lambda x: x.get("_ai", 0), reverse=True)
        for i, it in enumerate(raw[:28], 1):
            it.pop("_ai", None)
            it["rank"] = i
            items.append(it)
        return items
    if src == "bilibili":
        d = _http_get_json("https://api.bilibili.com/x/web-interface/popular?ps=25&pn=1")
        for i, v in enumerate((d.get("data") or {}).get("list") or [], 1):
            stat = v.get("stat") or {}
            items.append({
                "rank": i,
                "title": v.get("title") or "",
                "url": f"https://www.bilibili.com/video/{v.get('bvid', '')}",
                "hot": _fmt_hot_num(stat.get("view", 0)) + "播放",
                "tag": (v.get("rcmd_reason") or {}).get("content") or (v.get("owner") or {}).get("name") or "",
                "desc": (v.get("desc") or "").strip()[:80],
            })
    elif src == "weibo":
        d = None
        try:
            from curl_cffi import requests as creq
            r = creq.get(
                "https://weibo.com/ajax/side/hotSearch",
                impersonate="chrome",
                headers={"Referer": "https://weibo.com/"},
                timeout=10,
            )
            if r.status_code == 200:
                j = r.json()
                rt = (j.get("data") or {}).get("realtime") or []
                for i, g in enumerate(rt[:25], 1):
                    word = (g.get("word") or g.get("note") or "").strip()
                    if not word:
                        continue
                    items.append({
                        "rank": len(items) + 1,
                        "title": word,
                        "url": f"https://s.weibo.com/weibo?q={urllib.parse.quote('#' + word + '#')}",
                        "hot": _fmt_hot_num(g.get("num", 0)),
                        "tag": g.get("label_name") or g.get("icon_desc") or "",
                        "desc": "",
                    })
                d = j
        except Exception:
            d = None
        if not items:
            d = _http_get_json(
                "https://m.weibo.cn/api/container/getIndex?containerid=106003type%3D25%26t%3D3%26disable_hot%3D1%26filter_type%3Drealtimehot",
                headers={"Referer": "https://m.weibo.cn/", "X-Requested-With": "XMLHttpRequest", "MWeibo-Pwa": "1"},
            )
            cards = (d.get("data") or {}).get("cards") or []
            group = []
            for c in cards:
                if c.get("card_group"):
                    group = c["card_group"]
                    break
            rank = 0
            for g in group:
                title = (g.get("desc") or "").strip()
                if not title or g.get("promotion"):
                    continue
                rank += 1
                ext = str(g.get("desc_extr") or "")
                items.append({
                    "rank": rank,
                    "title": title,
                    "url": f"https://s.weibo.com/weibo?q={urllib.parse.quote('#' + title + '#')}",
                    "hot": _fmt_hot_num(re.sub(r"[^\d]", "", ext)) if re.search(r"\d", ext) else ext,
                    "tag": "",
                    "desc": "",
                })
                if rank >= 25:
                    break
    elif src == "douyin":
        d = _http_get_json("https://www.iesdouyin.com/web/api/v2/hotsearch/billboard/word/")
        for i, v in enumerate((d.get("word_list") or [])[:25], 1):
            word = v.get("word") or ""
            items.append({
                "rank": i,
                "title": word,
                "url": f"https://www.douyin.com/search/{urllib.parse.quote(word)}",
                "hot": _fmt_hot_num(v.get("hot_value", 0)),
                "tag": "热" if v.get("label") == 3 else ("新" if v.get("label") == 1 else ""),
                "desc": "",
            })
    elif src == "baidu":
        d = _http_get_json("https://top.baidu.com/api/board?platform=wise&tab=realtime")
        cards = ((d.get("data") or {}).get("cards") or [{}])[0]
        raw_list = cards.get("content") or []
        if raw_list and isinstance(raw_list[0], dict) and "content" in raw_list[0]:
            raw_list = raw_list[0]["content"]
        for i, v in enumerate(raw_list[:25], 1):
            title = v.get("word") or v.get("query") or ""
            items.append({
                "rank": i,
                "title": title,
                "url": v.get("url") or f"https://www.baidu.com/s?wd={urllib.parse.quote(title)}",
                "hot": _fmt_hot_num(v.get("hotScore", 0)),
                "tag": v.get("hotTag") or "",
                "desc": (v.get("desc") or "").strip()[:80],
            })
    elif src == "toutiao":
        d = _http_get_json("https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc")
        for i, v in enumerate((d.get("data") or [])[:25], 1):
            items.append({
                "rank": i,
                "title": v.get("Title") or "",
                "url": v.get("Url") or "",
                "hot": _fmt_hot_num(v.get("HotValue", 0)),
                "tag": v.get("LabelDesc") or "",
                "desc": "",
            })
    elif src == "github":
        since = (datetime.date.today() - datetime.timedelta(days=14)).strftime("%Y-%m-%d")
        d = _http_get_json(
            f"https://api.github.com/search/repositories?q=created:>{since}&sort=stars&order=desc&per_page=20",
            headers={"Accept": "application/vnd.github+json"},
        )
        for i, v in enumerate((d.get("items") or [])[:20], 1):
            items.append({
                "rank": i,
                "title": v.get("full_name") or "",
                "url": v.get("html_url") or "",
                "hot": f"★ {_fmt_hot_num(v.get('stargazers_count', 0))}",
                "tag": v.get("language") or "",
                "desc": (v.get("description") or "").strip()[:90],
            })
    elif src == "hn":
        d = _http_get_json("https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=25")
        for i, v in enumerate((d.get("hits") or [])[:25], 1):
            oid = v.get("objectID") or ""
            items.append({
                "rank": i,
                "title": v.get("title") or "",
                "url": v.get("url") or f"https://news.ycombinator.com/item?id={oid}",
                "hot": f"▲ {v.get('points', 0)} · 💬 {v.get('num_comments', 0)}",
                "tag": v.get("author") or "",
                "desc": "",
            })
    else:
        raise ValueError(f"不支持的热榜来源: {src}")
    return items


def get_hot_trends(source: str = "bilibili", force: bool = False) -> dict:
    src = (source or "bilibili").strip().lower()
    now = time.time()
    with _hot_lock:
        cached = _hot_cache.get(src)
        if cached and not force and (now - cached["ts"] < HOT_TTL):
            return {
                "source": src,
                "sources": HOT_SOURCES,
                "updated": int(cached["ts"]),
                "cached": True,
                "items": cached["items"],
            }
    items = _fetch_hot_source(src)
    with _hot_lock:
        _hot_cache[src] = {"ts": now, "items": items}
    return {
        "source": src,
        "sources": HOT_SOURCES,
        "updated": int(now),
        "cached": False,
        "items": items,
    }


# ============================================================
# 3. 网络与隐私中心 (LAN Scan / Speedtest / AES-256-GCM Vault + 2FA)
# ============================================================

_lan_lock = threading.Lock()
_lan_last_result = {"scanning": False, "updated": 0, "subnet": "", "self_ip": "", "devices": []}


def _known_devices_path(base_dir: str) -> str:
    return os.path.join(base_dir, "known_devices.json")


def _load_known_devices(base_dir: str) -> dict:
    p = _known_devices_path(base_dir)
    if os.path.isfile(p):
        try:
            with open(p, "r", encoding="utf-8") as f:
                d = json.load(f)
            if isinstance(d, dict):
                return d
        except Exception:
            pass
    return {}


def save_known_device_label(base_dir: str, ip: str, label: str, trusted: bool = True) -> dict:
    ip = (ip or "").strip()
    if not re.fullmatch(r"\d{1,3}(?:\.\d{1,3}){3}", ip):
        raise ValueError("无效的 IP 地址")
    known = _load_known_devices(base_dir)
    lbl = (label or "").strip()[:40]
    if not lbl and not trusted:
        known.pop(ip, None)
    else:
        known[ip] = {"label": lbl, "trusted": bool(trusted)}
    p = _known_devices_path(base_dir)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(known, f, ensure_ascii=False, indent=2)
    return known


def _detect_local_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "192.168.1.17"


def _probe_host(ip: str, self_ip: str) -> dict | None:
    if ip == self_ip:
        return {
            "ip": ip,
            "hostname": "NovaNAS (本机)",
            "latency_ms": 0.1,
            "ports": [8888, 8022],
            "is_self": True,
        }
    t0 = time.time()
    alive = False
    latency_ms = None
    try:
        r = subprocess.run(
            ["ping", "-c", "1", "-W", "1", ip],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=2.2,
        )
        if r.returncode == 0:
            alive = True
            m = re.search(r"time=([\d.]+)\s*ms", r.stdout)
            latency_ms = round(float(m.group(1)), 1) if m else round((time.time() - t0) * 1000, 1)
    except Exception:
        pass

    open_ports = []
    if alive:
        for port in (80, 443, 22, 445, 7897, 8080, 62078):
            try:
                s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                s.settimeout(0.18)
                if s.connect_ex((ip, port)) == 0:
                    open_ports.append(port)
                s.close()
            except Exception:
                pass
    else:
        # Quick TCP probe for devices blocking ICMP (e.g. iPhone 62078 / Windows 445)
        for port in (80, 445, 62078):
            try:
                s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                s.settimeout(0.15)
                if s.connect_ex((ip, port)) == 0:
                    alive = True
                    open_ports.append(port)
                    latency_ms = round((time.time() - t0) * 1000, 1)
                s.close()
            except Exception:
                pass

    if not alive:
        return None

    # Guess device hint from ports/IP (avoid blocking DNS getnameinfo/gethostbyaddr on Android)
    hint = ""
    if ip.endswith(".1"):
        hint = "路由器/网关"
    elif 62078 in open_ports:
        hint = "Apple 设备 (iPhone/iPad)"
    elif 7897 in open_ports or 445 in open_ports or 22 in open_ports:
        hint = "电脑 / 服务器"
    elif 80 in open_ports or 443 in open_ports:
        hint = "智能家居 / Web 设备"

    return {
        "ip": ip,
        "hostname": hint or "在线设备",
        "latency_ms": latency_ms,
        "ports": open_ports,
        "is_self": False,
    }


def scan_lan_devices(base_dir: str, force: bool = False) -> dict:
    known = _load_known_devices(base_dir)
    self_ip = _detect_local_ip()
    parts = self_ip.split(".")
    prefix = ".".join(parts[:3]) if len(parts) == 4 else "192.168.1"

    with _lan_lock:
        if not force and _lan_last_result["updated"] > 0 and (time.time() - _lan_last_result["updated"] < 90):
            devs = []
            for d in _lan_last_result["devices"]:
                item = dict(d)
                k = known.get(item["ip"])
                item["label"] = (k or {}).get("label") or ("NovaNAS 本机" if item["is_self"] else "")
                item["trusted"] = bool((k or {}).get("trusted")) or item["is_self"] or item["ip"].endswith(".1")
                devs.append(item)
            return {
                "subnet": f"{prefix}.0/24",
                "self_ip": self_ip,
                "updated": _lan_last_result["updated"],
                "devices": devs,
            }

    ips = [f"{prefix}.{i}" for i in range(1, 255)]
    found = []
    with ThreadPoolExecutor(max_workers=64) as ex:
        for res in ex.map(lambda x: _probe_host(x, self_ip), ips):
            if res:
                found.append(res)

    found.sort(key=lambda d: int(d["ip"].split(".")[-1]))
    now_ts = int(time.time())
    with _lan_lock:
        _lan_last_result["updated"] = now_ts
        _lan_last_result["subnet"] = f"{prefix}.0/24"
        _lan_last_result["self_ip"] = self_ip
        _lan_last_result["devices"] = found

    devs = []
    for d in found:
        item = dict(d)
        k = known.get(item["ip"])
        item["label"] = (k or {}).get("label") or ("NovaNAS 本机" if item["is_self"] else "")
        item["trusted"] = bool((k or {}).get("trusted")) or item["is_self"] or item["ip"].endswith(".1")
        devs.append(item)

    return {
        "subnet": f"{prefix}.0/24",
        "self_ip": self_ip,
        "updated": now_ts,
        "devices": devs,
    }


# ---------- 私有加密密码箱 + 2FA TOTP ----------

_vault_lock = threading.Lock()


def _vault_path(base_dir: str) -> str:
    return os.path.join(base_dir, "vault_data.json")


def _derive_key(master: str, salt: bytes) -> bytes:
    return hashlib.pbkdf2_hmac("sha256", master.encode("utf-8"), salt, 120000, dklen=32)


def _aes_encrypt(key: bytes, plaintext: bytes) -> dict:
    from Cryptodome.Cipher import AES
    nonce = secrets.token_bytes(12)
    cipher = AES.new(key, AES.MODE_GCM, nonce=nonce)
    ct, tag = cipher.encrypt_and_digest(plaintext)
    return {
        "nonce": base64.b64encode(nonce).decode("ascii"),
        "tag": base64.b64encode(tag).decode("ascii"),
        "ct": base64.b64encode(ct).decode("ascii"),
    }


def _aes_decrypt(key: bytes, blob: dict) -> bytes:
    from Cryptodome.Cipher import AES
    nonce = base64.b64decode(blob["nonce"])
    tag = base64.b64decode(blob["tag"])
    ct = base64.b64decode(blob["ct"])
    cipher = AES.new(key, AES.MODE_GCM, nonce=nonce)
    return cipher.decrypt_and_verify(ct, tag)


def compute_totp(secret: str, period: int = 30, digits: int = 6) -> dict:
    raw = re.sub(r"[\s\-]+", "", (secret or "")).upper()
    if not raw:
        return {"code": "", "remaining": 0}
    # Pad base32
    pad = (-len(raw)) % 8
    try:
        key = base64.b32decode(raw + "=" * pad, casefold=True)
    except Exception:
        return {"code": "无效密钥", "remaining": 0}
    now = int(time.time())
    counter = now // period
    remaining = period - (now % period)
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code_int = (struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF) % (10 ** digits)
    return {"code": str(code_int).zfill(digits), "remaining": remaining}


def get_vault_status(base_dir: str) -> dict:
    p = _vault_path(base_dir)
    if not os.path.isfile(p):
        return {"initialized": False}
    try:
        with open(p, "r", encoding="utf-8") as f:
            d = json.load(f)
        return {"initialized": bool(d.get("salt") and d.get("blob"))}
    except Exception:
        return {"initialized": False}


def init_vault(base_dir: str, master: str) -> dict:
    master = (master or "").strip()
    if len(master) < 4:
        raise ValueError("主密码至少 4 位")
    with _vault_lock:
        if get_vault_status(base_dir)["initialized"]:
            raise ValueError("密码箱已初始化，请直接解锁")
        salt = secrets.token_bytes(16)
        key = _derive_key(master, salt)
        blob = _aes_encrypt(key, json.dumps([], ensure_ascii=False).encode("utf-8"))
        p = _vault_path(base_dir)
        with open(p, "w", encoding="utf-8") as f:
            json.dump({"v": 1, "salt": base64.b64encode(salt).decode("ascii"), "blob": blob}, f, indent=2)
        try:
            os.chmod(p, 0o600)
        except OSError:
            pass
    return {"ok": True, "entries": []}


def _read_vault_entries(base_dir: str, master: str) -> tuple[bytes, bytes, list]:
    p = _vault_path(base_dir)
    if not os.path.isfile(p):
        raise ValueError("密码箱尚未初始化")
    with open(p, "r", encoding="utf-8") as f:
        d = json.load(f)
    salt = base64.b64decode(d["salt"])
    key = _derive_key(master, salt)
    try:
        plain = _aes_decrypt(key, d["blob"])
    except Exception:
        raise ValueError("主密码错误，解密失败")
    return salt, key, json.loads(plain.decode("utf-8"))


def _write_vault_entries(base_dir: str, salt: bytes, key: bytes, entries: list) -> None:
    blob = _aes_encrypt(key, json.dumps(entries, ensure_ascii=False).encode("utf-8"))
    p = _vault_path(base_dir)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump({"v": 1, "salt": base64.b64encode(salt).decode("ascii"), "blob": blob}, f, indent=2)
    os.replace(tmp, p)
    try:
        os.chmod(p, 0o600)
    except OSError:
        pass


def _attach_totp(entries: list) -> list:
    out = []
    for e in entries:
        item = dict(e)
        sec = (item.get("totp_secret") or "").strip()
        if sec:
            t = compute_totp(sec)
            item["totp_code"] = t["code"]
            item["totp_remaining"] = t["remaining"]
        else:
            item["totp_code"] = ""
            item["totp_remaining"] = 0
        out.append(item)
    return out


def unlock_vault(base_dir: str, master: str) -> list:
    with _vault_lock:
        _, _, entries = _read_vault_entries(base_dir, master)
    return _attach_totp(entries)


def save_vault_entry(base_dir: str, master: str, entry: dict) -> list:
    title = str(entry.get("title") or "").strip()[:60]
    if not title:
        raise ValueError("标题/网站名称不能为空")
    with _vault_lock:
        salt, key, entries = _read_vault_entries(base_dir, master)
        eid = str(entry.get("id") or "").strip()
        now_ts = int(time.time())
        rec = {
            "id": eid or f"v_{now_ts}_{secrets.token_hex(3)}",
            "title": title,
            "username": str(entry.get("username") or "").strip()[:120],
            "password": str(entry.get("password") or "")[:200],
            "url": str(entry.get("url") or "").strip()[:240],
            "totp_secret": re.sub(r"\s+", "", str(entry.get("totp_secret") or "")).upper()[:128],
            "note": str(entry.get("note") or "").strip()[:300],
            "updated": now_ts,
        }
        updated = False
        if eid:
            for i, old in enumerate(entries):
                if old.get("id") == eid:
                    entries[i] = rec
                    updated = True
                    break
        if not updated:
            entries.insert(0, rec)
        _write_vault_entries(base_dir, salt, key, entries)
    return _attach_totp(entries)


def delete_vault_entry(base_dir: str, master: str, entry_id: str) -> list:
    eid = (entry_id or "").strip()
    with _vault_lock:
        salt, key, entries = _read_vault_entries(base_dir, master)
        entries = [e for e in entries if e.get("id") != eid]
        _write_vault_entries(base_dir, salt, key, entries)
    return _attach_totp(entries)


# ============================================================
# 4. 远程控制电脑 (PC Remote Control Proxy + WOL)
# ============================================================

def _pc_cfg_path(base_dir: str) -> str:
    return os.path.join(base_dir, "pc_agent_config.json")


def load_pc_config(base_dir: str) -> dict:
    p = _pc_cfg_path(base_dir)
    if os.path.isfile(p):
        try:
            d = json.load(open(p, "r", encoding="utf-8"))
            if isinstance(d, dict):
                return d
        except Exception:
            pass
    return {"name": "我的电脑", "host": "", "port": 9876, "mac": "", "token": ""}


def _pc_req(cfg: dict, method: str, endpoint: str, payload=None, timeout: int = 8) -> dict:
    host = (cfg.get("host") or "").strip()
    port = int(cfg.get("port") or 9876)
    tok = (cfg.get("token") or "").strip()
    if not host or not tok:
        raise RuntimeError("尚未配置电脑 Agent 连接信息")
    url = f"http://{host}:{port}{endpoint}"
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    hdrs = {"X-Agent-Token": tok}
    if data is not None:
        hdrs["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8", "ignore"))


def get_pc_status(base_dir: str) -> dict:
    cfg = load_pc_config(base_dir)
    pub = {
        "name": cfg.get("name") or "我的电脑",
        "configured": bool(cfg.get("host") and cfg.get("token")),
        "has_mac": bool(cfg.get("mac")),
    }
    if not pub["configured"]:
        return {**pub, "online": False, "error": "尚未配置电脑远程 Agent"}
    try:
        st = _pc_req(cfg, "GET", "/status", timeout=4)
        return {**pub, **st, "online": True}
    except Exception:
        return {**pub, "online": False, "error": "电脑当前离线或已休眠（可点击 WOL 远程开机）"}


def pc_remote_action(base_dir: str, action_type: str, params: dict = None, lan_ip: str = "") -> dict:
    cfg = load_pc_config(base_dir)
    params = params or {}
    act = (action_type or "").strip().lower()

    if act == "wol":
        mac = (params.get("mac") or cfg.get("mac") or "").strip()
        if not mac:
            raise RuntimeError("尚未配置电脑网卡 MAC 地址")
        import fun_features
        res = fun_features.wake_wol_device(base_dir, mac=mac, lan_ip=lan_ip)
        return {"ok": True, "message": f"已发送 WOL 魔术包唤醒电脑 ({res.get('mac')})"}

    if act == "power":
        return _pc_req(cfg, "POST", "/power", {
            "action": params.get("action") or "",
            "minutes": int(params.get("minutes") or 0),
        }, timeout=8)

    if act == "volume":
        payload = {}
        if "level" in params and params["level"] is not None:
            payload["level"] = int(params["level"])
        if "mute" in params:
            payload["mute"] = params["mute"]
        return _pc_req(cfg, "POST", "/volume", payload, timeout=6)

    if act == "open_url":
        return _pc_req(cfg, "POST", "/open_url", {"url": str(params.get("url") or "")}, timeout=6)

    if act == "clipboard":
        return _pc_req(cfg, "POST", "/clipboard", {"text": str(params.get("text") or "")}, timeout=6)

    if act == "exec":
        return _pc_req(cfg, "POST", "/exec", {"cmd": str(params.get("cmd") or "")}, timeout=24)

    raise ValueError(f"不支持的电脑操作类型: {act}")


def mint_pc_rdp_token(base_dir: str, params: dict = None) -> dict:
    cfg = load_pc_config(base_dir)
    host = (cfg.get("host") or "").strip()
    rdp_port = int(cfg.get("rdp_bridge_port") or 9877)
    tok = (cfg.get("token") or "").strip()
    if not host or not tok:
        raise RuntimeError("尚未配置电脑 Agent 连接信息")
    params = params or {}
    payload = {
        "username": str(params.get("username") or "").strip(),
        "password": str(params.get("password") or ""),
        "port": int(params.get("port") or 3390),
        "width": int(params.get("width") or 1280),
        "height": int(params.get("height") or 800),
        "dpi": int(params.get("dpi") or 96),
        "security": str(params.get("security") or "any"),
        "quality": str(params.get("quality") or "high"),
    }
    url = f"http://{host}:{rdp_port}/mint"
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"X-Agent-Token": tok, "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=8) as r:
        return json.loads(r.read().decode("utf-8", "ignore"))

