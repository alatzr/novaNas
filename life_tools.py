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
import ipaddress
import json
import os
import queue
import re
import secrets
import socket
import struct
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from backend.atomic_io import save_json_file

# ============================================================
# 1. 账单统计系统 (Bills)
# ============================================================

BILL_CATEGORIES = [
    "餐饮", "零食饮品", "烟酒茶", "交通", "居住", "会员订阅", "数码云服务",
    "礼品鲜花", "购物", "娱乐", "运动健身", "医疗", "社交", "其他",
    "工资", "兼职", "理财", "退款",
]

_EXPENSE_CATEGORY_RULES = [
    ("烟酒茶", re.compile(r"买烟|香烟|抽烟|白沙|中华|芙蓉王|利群|玉溪|云烟|荷花|黄鹤楼|电子烟|烟弹|白酒|啤酒|红酒|洋酒|喝酒|茅台|五粮液|茶叶|普洱|龙井", re.I)),
    ("会员订阅", re.compile(r"会员|订阅|VIP|SVIP|剪映|网易云|QQ音乐|爱奇艺|腾讯视频|优酷|B站大会员|百度网盘|夸克|WPS|iCloud|Apple\s*One|Netflix|Spotify|YouTube|ChatGPT\s*Plus|Claude\s*Pro|续费", re.I)),
    ("数码云服务", re.compile(r"域名|服务器|VPS|云主机|云服务器|京东云|阿里云|腾讯云|Cloudflare|API|Token|额度|机场|节点|梯子|代理|流量包|软件购买|SSL|主机|硬盘|键盘|鼠标|耳机|数据线|充电器|数码", re.I)),
    ("礼品鲜花", re.compile(r"鲜花|花束|玫瑰|康乃馨|买花|送花|礼物|礼品|礼盒|伴手礼|生日礼|节日礼|纪念日", re.I)),
    ("运动健身", re.compile(r"健身|哑铃|瑜伽垫|跳绳|蛋白粉|肌酸|健身房|私教|跑鞋|运动服|护膝|弹力带", re.I)),
    ("医疗", re.compile(r"医院|挂号|买药|药店|感冒药|体检|看病|牙科|诊所|医疗|医保|维生素|保健品", re.I)),
    ("居住", re.compile(r"房租|水费|电费|燃气|煤气|物业|宽带|网费|暖气|家政|维修|家居", re.I)),
    ("交通", re.compile(r"充电|打车|滴滴|高德|地铁|公交|高铁|火车|机票|加油|停车|高速|过路费|共享单车|电动车", re.I)),
    ("零食饮品", re.compile(r"零食|魔芋爽|辣条|薯片|饼干|坚果|糖果|巧克力|可乐|雪碧|奶茶|咖啡|瑞幸|星巴克|霸王茶姬|蜜雪|喜茶|饮料|矿泉水|酸奶|冰淇淋", re.I)),
    ("餐饮", re.compile(r"早饭|早餐|午饭|午餐|晚饭|晚餐|夜宵|外卖|美团|饿了么|买菜|排骨|猪肉|牛肉|羊肉|鸡肉|牛蛙|鲈鱼|鱼|虾|蔬菜|水果|蒜|葱|小米辣|豆腐乳|豆浆|包子|面条|米饭|火锅|烧烤|食堂|餐厅|饭店", re.I)),
    ("娱乐", re.compile(r"电影|影院|游戏|Steam|Switch|PS5|充值|氪金|KTV|密室|剧本杀|演唱会|门票|桌游|漫画|小说", re.I)),
    ("社交", re.compile(r"请客|聚餐|聚会|红包|份子钱|随礼|转账|AA", re.I)),
    ("购物", re.compile(r"淘宝|京东|拼多多|抖音商城|超市|日用|纸巾|洗衣液|洗发水|牙膏|衣服|裤子|鞋子|帽子|外套|护肤|理发", re.I)),
]


def infer_bill_category(note: str, btype: str = "expense", current_cat: str = "") -> str:
    """当分类为空或笼统的'其他'时，根据备注自动匹配更精准的细分分类。"""
    cat = (current_cat or "").strip()[:20]
    if btype == "income":
        if cat and cat != "其他":
            return cat
        txt = note or ""
        if re.search(r"退款|退货|返现|报销", txt):
            return "退款"
        if re.search(r"兼职|外包|副业|稿费", txt):
            return "兼职"
        if re.search(r"理财|利息|分红|基金|股票|收益", txt):
            return "理财"
        return "工资"
    if cat and cat != "其他":
        return cat
    txt = (note or "").strip()
    if txt:
        for target_cat, pat in _EXPENSE_CATEGORY_RULES:
            if pat.search(txt):
                return target_cat
    return "其他"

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
    save_json_file(_bills_path(base_dir), data)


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
            note = str(raw.get("note") or raw.get("merchant") or raw.get("title") or "").strip()[:120]
            raw_cat = str(raw.get("category") or "").strip()[:20]
            cat = infer_bill_category(note, btype, raw_cat)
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


def update_bill_record(
    base_dir: str,
    bill_id: str,
    category: str = None,
    note: str = None,
    amount=None,
    date: str = None,
    btype: str = None,
) -> dict | None:
    bid = (bill_id or "").strip()
    if not bid:
        return None
    with _bills_lock:
        data = _load_bills(base_dir)
        for r in data["records"]:
            if r.get("id") == bid:
                if btype is not None:
                    bt = str(btype).strip().lower()
                    r["type"] = "income" if bt in ("income", "收入", "in", "+") else "expense"
                if amount is not None:
                    try:
                        amt = round(abs(float(amount)), 2)
                        if amt > 0:
                            r["amount"] = amt
                    except (TypeError, ValueError):
                        pass
                if date is not None and str(date).strip():
                    r["date"] = _norm_date(str(date))
                if category is not None and str(category).strip():
                    r["category"] = str(category).strip()[:20]
                if note is not None:
                    r["note"] = str(note).strip()[:120]
                data["records"].sort(key=lambda x: (x.get("date", ""), x.get("created", 0)), reverse=True)
                _save_bills(base_dir, data)
                return r
    return None


def reclassify_other_bills(base_dir: str) -> list:
    """将历史账单中分类为'其他'的记录按细分规则自动归类，返回变更清单。"""
    changes = []
    with _bills_lock:
        data = _load_bills(base_dir)
        dirty = False
        for r in data.get("records", []):
            old_cat = r.get("category") or "其他"
            if old_cat != "其他":
                continue
            new_cat = infer_bill_category(r.get("note") or "", r.get("type") or "expense", "")
            if new_cat != old_cat:
                r["category"] = new_cat
                dirty = True
                changes.append({
                    "id": r.get("id"),
                    "date": r.get("date"),
                    "amount": r.get("amount"),
                    "note": r.get("note"),
                    "old": old_cat,
                    "new": new_cat,
                })
        if dirty:
            _save_bills(base_dir, data)
    return changes


def update_bill_budget(base_dir: str, budget: float) -> float:
    b = round(max(0.0, float(budget)), 2)
    with _bills_lock:
        data = _load_bills(base_dir)
        data["budget"] = b
        _save_bills(base_dir, data)
    return b


def get_bills_summary(base_dir: str, month: str = "") -> dict:
    import calendar
    with _bills_lock:
        data = _load_bills(base_dir)
    all_recs = data.get("records", [])
    budget = float(data.get("budget") or 3000.0)

    today_dt = datetime.date.today()
    today_str = today_dt.strftime("%Y-%m-%d")
    yesterday_str = (today_dt - datetime.timedelta(days=1)).strftime("%Y-%m-%d")
    week_start_str = (today_dt - datetime.timedelta(days=today_dt.weekday())).strftime("%Y-%m-%d")
    cur_month = today_dt.strftime("%Y-%m")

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

    # Always compute real-time Today / Yesterday / This Week from all_recs
    today_exp = today_inc = 0.0
    today_cnt = 0
    yest_exp = 0.0
    week_exp = week_inc = 0.0
    week_cnt = 0
    for r in all_recs:
        amt = float(r.get("amount") or 0)
        tp = r.get("type") or "expense"
        d = str(r.get("date") or "")
        if d == today_str:
            today_cnt += 1
            if tp == "income":
                today_inc += amt
            else:
                today_exp += amt
        elif d == yesterday_str and tp != "income":
            yest_exp += amt
        if week_start_str <= d <= today_str:
            week_cnt += 1
            if tp == "income":
                week_inc += amt
            else:
                week_exp += amt

    # Previous month comparison (when viewing a specific YYYY-MM)
    prev_month_str = ""
    prev_exp = 0.0
    prev_delta_pct = None
    if target_month != "all":
        ty, tm = int(target_month[:4]), int(target_month[5:7])
        py, pm = (ty - 1, 12) if tm == 1 else (ty, tm - 1)
        prev_month_str = f"{py:04d}-{pm:02d}"
        for r in all_recs:
            if str(r.get("date") or "").startswith(prev_month_str) and (r.get("type") or "expense") != "income":
                prev_exp += float(r.get("amount") or 0)
        prev_exp = round(prev_exp, 2)

    total_expense = 0.0
    total_income = 0.0
    cat_map = {}
    daily_map = {}
    expense_recs = []

    for r in recs:
        amt = float(r.get("amount") or 0)
        tp = r.get("type") or "expense"
        day = str(r.get("date") or "")
        dm = daily_map.setdefault(day, {"day": day, "expense": 0.0, "income": 0.0, "count": 0})
        dm["count"] += 1
        if tp == "income":
            total_income += amt
            dm["income"] = round(dm["income"] + amt, 2)
        else:
            total_expense += amt
            expense_recs.append(r)
            cat = r.get("category") or "其他"
            cm = cat_map.setdefault(cat, {"category": cat, "amount": 0.0, "count": 0})
            cm["amount"] = round(cm["amount"] + amt, 2)
            cm["count"] += 1
            dm["expense"] = round(dm["expense"] + amt, 2)

    total_expense = round(total_expense, 2)
    total_income = round(total_income, 2)
    if prev_exp > 0:
        prev_delta_pct = round((total_expense - prev_exp) / prev_exp * 100.0, 1)

    by_category = sorted(cat_map.values(), key=lambda x: x["amount"], reverse=True)
    for c in by_category:
        c["pct"] = round((c["amount"] / total_expense * 100.0), 1) if total_expense > 0 else 0.0

    # Daily average & remaining daily allowance
    elapsed_days = 1
    remaining_days = 0
    days_in_month = 30
    if target_month != "all":
        ty, tm = int(target_month[:4]), int(target_month[5:7])
        days_in_month = calendar.monthrange(ty, tm)[1]
        if target_month == cur_month:
            elapsed_days = max(1, today_dt.day)
            remaining_days = max(1, days_in_month - today_dt.day + 1)
        else:
            elapsed_days = days_in_month
            remaining_days = 0
    else:
        elapsed_days = max(1, len(daily_map))
        remaining_days = 0

    daily_avg = round(total_expense / elapsed_days, 2) if total_expense > 0 else 0.0
    budget_remaining = round(budget - total_expense, 2)
    daily_allowance = round(max(0.0, budget_remaining) / remaining_days, 2) if remaining_days > 0 else 0.0

    # Full calendar_days map for spending calendar heatmap + 14-day/month trend
    daily_sorted = sorted(daily_map.values(), key=lambda x: x["day"])
    daily_trend = daily_sorted[-31:]
    top_expenses = sorted(expense_recs, key=lambda r: float(r.get("amount") or 0), reverse=True)[:5]
    budget_pct = round((total_expense / budget * 100.0), 1) if budget > 0 else 0.0

    return {
        "month": target_month,
        "today_date": today_str,
        "available_months": available_months,
        "budget": budget,
        "budget_pct": budget_pct,
        "budget_remaining": budget_remaining,
        "daily_avg": daily_avg,
        "remaining_days": remaining_days,
        "daily_allowance": daily_allowance,
        "days_in_month": days_in_month,
        "total_expense": total_expense,
        "total_income": total_income,
        "net": round(total_income - total_expense, 2),
        "count": len(recs),
        "today": {
            "date": today_str,
            "expense": round(today_exp, 2),
            "income": round(today_inc, 2),
            "count": today_cnt,
            "yesterday_expense": round(yest_exp, 2),
        },
        "week": {
            "start": week_start_str,
            "expense": round(week_exp, 2),
            "income": round(week_inc, 2),
            "count": week_cnt,
        },
        "prev_month": {
            "month": prev_month_str,
            "expense": prev_exp,
            "delta_pct": prev_delta_pct,
        },
        "by_category": by_category,
        "daily_trend": daily_trend,
        "calendar_days": daily_map,
        "top_expenses": top_expenses,
        "records": recs[:400],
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
    {"id": "x", "name": "X 热点", "icon": "𝕏"},
    {"id": "github", "name": "GitHub 热门", "icon": "💻"},
    {"id": "hn", "name": "Hacker News", "icon": "🟠"},
]

_X_TREND_REGIONS = {
    "zh": ("中文圈", "", ""),
    "world": ("全球", "", ""),
    "us": ("美国", "united-states/", "united-states/"),
    "jp": ("日本", "japan/", "japan/"),
    "sg": ("新加坡", "singapore/", "singapore/"),
    "kr": ("韩国", "korea/", "korea/"),
    "uk": ("英国", "united-kingdom/", "united-kingdom/"),
}


def _resolve_hot_proxy() -> str:
    """Resolve local proxy URL (pica_config.json or local Mihomo 127.0.0.1:7890) for global trend sources."""
    try:
        cfg_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "pica_config.json")
        if os.path.isfile(cfg_path):
            with open(cfg_path, "r", encoding="utf-8") as f:
                px = str((json.load(f) or {}).get("proxy") or "").strip()
            if px:
                return px
    except Exception:
        pass
    try:
        with socket.create_connection(("127.0.0.1", 7890), timeout=0.4):
            return "http://127.0.0.1:7890"
    except Exception:
        return ""


def _parse_x_count(raw_str: str) -> str:
    txt = (raw_str or "").strip()
    if not txt or "view details" in txt.lower() or "under" in txt.lower():
        return ""
    m = re.search(r"([\d,.]+)\s*([kKmM])?", txt)
    if not m:
        return ""
    try:
        val = float(m.group(1).replace(",", ""))
        unit = (m.group(2) or "").lower()
        if unit == "m":
            val *= 1_000_000
        elif unit == "k":
            val *= 1_000
        return f"{_fmt_hot_num(int(val))} 推文"
    except Exception:
        return ""


def _fmt_rel_time_cn(ts: int) -> str:
    if not ts:
        return "X 热议"
    diff = max(0, int(time.time()) - int(ts))
    if diff < 600:
        return "刚刚"
    if diff < 3600:
        return f"{diff // 60}分钟前"
    if diff < 86400:
        return f"{diff // 3600}小时前"
    return f"{diff // 86400}天前"


def _fetch_x_chinese_trends(opener, hdrs: dict) -> list:
    """Fetch fresh viral Chinese-language X (Twitter) posts + fallback HK/TW X topic trends."""
    import html as _html
    import xml.etree.ElementTree as ET
    from email.utils import parsedate_to_datetime

    items = []
    seen = set()
    # Primary: Google News RSS indexed fresh viral x.com posts in Simplified & Traditional Chinese (ranked by relevance/heat)
    queries = [
        ("site:x.com when:3d", "zh-CN", "HK", "HK:zh-Hans"),
        ("site:x.com when:3d", "zh-TW", "TW", "TW:zh-Hant"),
    ]
    for q, hl, gl, ceid in queries:
        try:
            u = f"https://news.google.com/rss/search?q={urllib.parse.quote(q)}&hl={hl}&gl={gl}&ceid={ceid}"
            raw = opener.open(urllib.request.Request(u, headers=hdrs), timeout=10).read().decode("utf-8", "ignore")
            root = ET.fromstring(raw)
            for el in root.findall(".//item"):
                title = _html.unescape((el.findtext("title") or "")).strip()
                title = re.sub(r"\s*[-/]\s*(?:X|Twitter)\s*$", "", title, flags=re.I).strip()
                title_clean = re.sub(r"https?://t\.co/\S+", "", title).strip()
                link = (el.findtext("link") or "").strip()
                pub = (el.findtext("pubDate") or "").strip()
                if len(title_clean) < 8:
                    continue
                if not re.search(r"[\u4e00-\u9fff]{3,}", title_clean):
                    continue
                # Skip bare profile pages like "某某 (@handle)"
                if re.match(r"^[^\s]{1,30}\s*\(@[A-Za-z0-9_]+\)$", title_clean):
                    continue
                dedup_k = re.sub(r"\s+", "", title_clean)[:20].lower()
                if dedup_k in seen:
                    continue
                seen.add(dedup_k)
                ts = 0
                try:
                    ts = int(parsedate_to_datetime(pub).timestamp())
                except Exception:
                    pass
                m_tag = re.search(r"#([^\s#]{2,18})", title_clean)
                tag = f"#{m_tag.group(1)}" if m_tag else "𝕏 中文"
                short_title = title_clean if len(title_clean) <= 92 else (title_clean[:90].rstrip() + "…")
                desc = title_clean[90:190].strip() if len(title_clean) > 92 else ""
                items.append({
                    "rank": len(items) + 1,
                    "title": short_title,
                    "url": link or f"https://x.com/search?q={urllib.parse.quote(title_clean[:40])}",
                    "hot": _fmt_rel_time_cn(ts),
                    "tag": tag,
                    "desc": desc,
                })
                if len(items) >= 30:
                    break
        except Exception:
            continue
        if len(items) >= 30:
            break

    # Fallback: Google Trends TW + HK real-time Chinese topics linking straight into X search
    if not items:
        ns = {"ht": "https://trends.google.com/trending/rss"}
        for geo, lbl in (("TW", "𝕏 台湾热搜"), ("HK", "𝕏 香港热搜")):
            try:
                raw = opener.open(
                    urllib.request.Request(f"https://trends.google.com/trending/rss?geo={geo}", headers=hdrs),
                    timeout=8,
                ).read().decode("utf-8", "ignore")
                root = ET.fromstring(raw)
                for el in root.findall(".//item"):
                    t = (el.findtext("title") or "").strip()
                    if not t or t.lower() in seen:
                        continue
                    seen.add(t.lower())
                    tr = (el.findtext("ht:approx_traffic", default="", namespaces=ns) or "").strip()
                    ni = el.find("ht:news_item", namespaces=ns)
                    nt = (ni.findtext("ht:news_item_title", default="", namespaces=ns) if ni is not None else "").strip()
                    items.append({
                        "rank": len(items) + 1,
                        "title": t,
                        "url": f"https://x.com/search?q={urllib.parse.quote(t)}",
                        "hot": tr or "热搜",
                        "tag": lbl,
                        "desc": nt[:80],
                    })
                    if len(items) >= 30:
                        break
            except Exception:
                continue

    return items


def _fetch_x_trends(region: str = "zh") -> list:
    import html as _html
    reg = region if region in _X_TREND_REGIONS else "zh"
    reg_label, gdt_slug, t24_slug = _X_TREND_REGIONS[reg]
    proxy = _resolve_hot_proxy()
    opener = (
        urllib.request.build_opener(urllib.request.ProxyHandler({"http": proxy, "https": proxy}))
        if proxy
        else urllib.request.build_opener()
    )
    hdrs = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9,zh-CN;q=0.8",
    }

    if reg == "zh":
        items = _fetch_x_chinese_trends(opener, hdrs)
        if not items:
            raise RuntimeError("暂无法获取 X 中文热点（请确认内置 Mihomo 代理已启动）")
        return items

    items = []
    seen = set()

    # Primary: getdaytrends.com (lightweight HTML, accurate tweet volumes)
    try:
        url = f"https://getdaytrends.com/{gdt_slug}"
        page = opener.open(urllib.request.Request(url, headers=hdrs), timeout=10).read().decode("utf-8", "ignore")
        rows = re.findall(
            r'<td class="main"[^>]*>.*?<a[^>]*>(.*?)</a>.*?<span[^>]*>(.*?)</span>',
            page,
            re.S,
        )
        for raw_title, raw_vol in rows:
            title = _html.unescape(re.sub(r"<[^>]+>", "", raw_title)).strip()
            if not title or title.lower() in seen:
                continue
            seen.add(title.lower())
            vol_txt = _parse_x_count(_html.unescape(re.sub(r"<[^>]+>", "", raw_vol)))
            items.append({
                "rank": len(items) + 1,
                "title": title,
                "url": f"https://x.com/search?q={urllib.parse.quote(title)}",
                "hot": vol_txt or "X 热议",
                "tag": f"𝕏 {reg_label}",
                "desc": "",
            })
            if len(items) >= 30:
                break
    except Exception:
        items = []
        seen.clear()

    # Fallback: trends24.in (first hourly trend card)
    if not items:
        url = f"https://trends24.in/{t24_slug}"
        page = opener.open(urllib.request.Request(url, headers=hdrs), timeout=10).read().decode("utf-8", "ignore")
        m_ol = re.search(r'<ol[^>]*class=[^>]*trend[^>]*>(.*?)</ol>', page, re.S)
        if m_ol:
            for li in re.findall(r"<li[^>]*>(.*?)</li>", m_ol.group(1), re.S):
                m_a = re.search(r"<a[^>]*>(.*?)</a>", li, re.S)
                if not m_a:
                    continue
                title = _html.unescape(re.sub(r"<[^>]+>", "", m_a.group(1))).strip()
                if not title or title.lower() in seen:
                    continue
                seen.add(title.lower())
                m_cnt = re.search(r'data-count=["\']?(\d+)["\']?', li)
                m_txt = re.search(r'class=["\']?tweet-count["\']?[^>]*>(.*?)<', li, re.S)
                hot_str = ""
                if m_cnt and m_cnt.group(1):
                    hot_str = f"{_fmt_hot_num(int(m_cnt.group(1)))} 推文"
                elif m_txt:
                    hot_str = _parse_x_count(m_txt.group(1))
                items.append({
                    "rank": len(items) + 1,
                    "title": title,
                    "url": f"https://x.com/search?q={urllib.parse.quote(title)}",
                    "hot": hot_str or "X 热议",
                    "tag": f"𝕏 {reg_label}",
                    "desc": "",
                })
                if len(items) >= 30:
                    break

    if not items:
        raise RuntimeError("暂无法获取 X 热点（请确认内置 Mihomo 代理已启动）")
    return items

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


def _fetch_hot_source(src: str, region: str = "world") -> list:
    items = []
    if src == "x":
        return _fetch_x_trends(region=region)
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


def get_hot_trends(source: str = "bilibili", force: bool = False, region: str = "world") -> dict:
    src = (source or "bilibili").strip().lower()
    reg = (region or "world").strip().lower()
    if reg not in _X_TREND_REGIONS:
        reg = "world"
    cache_key = f"{src}:{reg}" if src == "x" else src
    now = time.time()
    with _hot_lock:
        cached = _hot_cache.get(cache_key)
        if cached and not force and (now - cached["ts"] < HOT_TTL):
            return {
                "source": src,
                "region": reg if src == "x" else "",
                "sources": HOT_SOURCES,
                "updated": int(cached["ts"]),
                "cached": True,
                "items": cached["items"],
            }
    items = _fetch_hot_source(src, region=reg)
    with _hot_lock:
        _hot_cache[cache_key] = {"ts": now, "items": items}
    return {
        "source": src,
        "region": reg if src == "x" else "",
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
    save_json_file(p, known)
    return known


def _detect_local_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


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
        if _lan_last_result.get("scanning"):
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
                "scanning": True,
                "devices": devs,
            }
        _lan_last_result["scanning"] = True

    found = []
    try:
        ips = [f"{prefix}.{i}" for i in range(1, 255)]
        with ThreadPoolExecutor(max_workers=24) as ex:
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
    finally:
        with _lan_lock:
            _lan_last_result["scanning"] = False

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
        save_json_file(p, {"v": 1, "salt": base64.b64encode(salt).decode("ascii"), "blob": blob})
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
    save_json_file(p, {"v": 1, "salt": base64.b64encode(salt).decode("ascii"), "blob": blob})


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

_pc_cfg_lock = threading.Lock()
_pc_scan_lock = threading.Lock()
_last_pc_scan_ts = 0.0


def _pc_cfg_path(base_dir: str) -> str:
    return os.path.join(base_dir, "pc_agent_config.json")


def _norm_mac(mac: str) -> str:
    clean = re.sub(r"[^0-9a-fA-F]", "", (mac or "").strip())
    if len(clean) != 12:
        return ""
    return ":".join(clean[i : i + 2].lower() for i in range(0, 12, 2))


def _is_lan_ipv4(ip: str) -> bool:
    try:
        addr = ipaddress.ip_address((ip or "").strip())
        return (
            addr.version == 4
            and addr.is_private
            and not addr.is_loopback
            and not addr.is_link_local
            and not addr.is_multicast
        )
    except ValueError:
        return False


def load_pc_config(base_dir: str) -> dict:
    p = _pc_cfg_path(base_dir)
    if os.path.isfile(p):
        try:
            with open(p, "r", encoding="utf-8") as f:
                d = json.load(f)
            if isinstance(d, dict):
                return d
        except Exception:
            pass
    return {"name": "我的电脑", "host": "", "port": 9876, "mac": "", "token": ""}


def save_pc_config(base_dir: str, cfg: dict) -> dict:
    p = _pc_cfg_path(base_dir)
    tmp = f"{p}.tmp.{os.getpid()}.{threading.get_ident()}"
    with _pc_cfg_lock:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(cfg, f, ensure_ascii=False, indent=2)
            f.write("\n")
        try:
            os.chmod(tmp, 0o600)
        except OSError:
            pass
        os.replace(tmp, p)
    return cfg


def _arp_find_ips_by_mac(target_mac: str, exclude_ip: str = "") -> list[str]:
    if not target_mac:
        return []
    found: list[str] = []
    try:
        with open("/proc/net/arp", "r", encoding="utf-8", errors="ignore") as f:
            for line in f.readlines()[1:]:
                parts = line.split()
                if len(parts) < 4:
                    continue
                ip, _hw, flags, mac = parts[0], parts[1], parts[2], parts[3]
                if flags == "0x0" or ip == exclude_ip:
                    continue
                if _norm_mac(mac) == target_mac and _is_lan_ipv4(ip) and ip not in found:
                    found.append(ip)
    except OSError:
        pass
    return found


def _verify_pc_agent_host(ip: str, port: int, token: str, expected_mac: str = "", timeout: float = 1.6) -> bool:
    if not _is_lan_ipv4(ip) or not token:
        return False
    url = f"http://{ip}:{port}/status"
    req = urllib.request.Request(url, headers={"X-Agent-Token": token}, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = json.loads(r.read().decode("utf-8", "ignore"))
        if not isinstance(data, dict) or not data.get("online"):
            return False
        got_mac = _norm_mac(str(data.get("mac") or ""))
        if expected_mac and got_mac and got_mac != expected_mac:
            return False
        return True
    except Exception:
        return False


_pc_status_cache = {"ts": 0.0, "data": None}
_pc_status_lock = threading.Lock()
_pc_sweep_running = False


def _invalidate_pc_status_cache() -> None:
    with _pc_status_lock:
        _pc_status_cache["ts"] = 0.0
        _pc_status_cache["data"] = None


def _discover_pc_ip(base_dir: str, cfg: dict, failed_host: str = "") -> str:
    """When saved PC IP fails, recover current LAN IP via sync ARP lookup and async TCP sweep."""
    global _last_pc_scan_ts, _pc_sweep_running
    tok = (cfg.get("token") or "").strip()
    if not tok:
        return ""
    port = int(cfg.get("port") or 9876)
    target_mac = _norm_mac(str(cfg.get("mac") or ""))

    # 1) Fast zero-cost lookup from kernel ARP table
    for cand in _arp_find_ips_by_mac(target_mac, exclude_ip=failed_host):
        if _verify_pc_agent_host(cand, port, tok, target_mac):
            cfg["host"] = cand
            save_pc_config(base_dir, cfg)
            return cand

    # 2) Rate-limited background TCP sweep on /24 subnet (never blocks caller thread)
    with _pc_scan_lock:
        now = time.time()
        if _pc_sweep_running or now - _last_pc_scan_ts < 300:
            return ""
        _last_pc_scan_ts = now
        _pc_sweep_running = True

    self_ip = _detect_local_ip()
    base_ip = self_ip if _is_lan_ipv4(self_ip) else failed_host
    if not _is_lan_ipv4(base_ip):
        with _pc_scan_lock:
            _pc_sweep_running = False
        return ""
    prefix = ".".join(base_ip.split(".")[:3])

    def _bg_sweep() -> None:
        global _pc_sweep_running
        try:
            def _tcp_open(ip: str) -> str:
                s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                s.settimeout(0.25)
                try:
                    return ip if s.connect_ex((ip, port)) == 0 else ""
                except OSError:
                    return ""
                finally:
                    s.close()

            candidates = [
                f"{prefix}.{i}" for i in range(1, 255)
                if f"{prefix}.{i}" not in (self_ip, failed_host)
            ]
            open_ips: list[str] = []
            with ThreadPoolExecutor(max_workers=24) as pool:
                for res in pool.map(_tcp_open, candidates):
                    if res:
                        open_ips.append(res)
            for cand in open_ips:
                if _verify_pc_agent_host(cand, port, tok, target_mac):
                    cur_cfg = load_pc_config(base_dir)
                    cur_cfg["host"] = cand
                    save_pc_config(base_dir, cur_cfg)
                    _invalidate_pc_status_cache()
                    break
        except Exception:
            pass
        finally:
            with _pc_scan_lock:
                _pc_sweep_running = False

    threading.Thread(target=_bg_sweep, name="novanas-pc-sweep", daemon=True).start()
    return ""


def update_pc_host_from_checkin(base_dir: str, remote_ip: str, token: str, mac: str = "", port: int = 0) -> dict:
    """Persist PC's new LAN IP pushed by novanas-pc-agent after boot/DHCP change."""
    cfg = load_pc_config(base_dir)
    saved_tok = (cfg.get("token") or "").strip()
    if not saved_tok or not token or not hmac.compare_digest(token.strip(), saved_tok):
        raise PermissionError("Unauthorized")

    ip = (remote_ip or "").strip()
    if not _is_lan_ipv4(ip):
        raise ValueError("仅接受合法的局域网 IPv4 地址")

    norm_in_mac = _norm_mac(mac)
    saved_mac = _norm_mac(str(cfg.get("mac") or ""))
    if saved_mac and norm_in_mac and norm_in_mac != saved_mac:
        raise PermissionError("MAC 地址与已绑定电脑不一致")

    changed = False
    old_host = (cfg.get("host") or "").strip()
    if old_host != ip:
        cfg["host"] = ip
        changed = True
    if norm_in_mac and not saved_mac:
        cfg["mac"] = norm_in_mac
        changed = True
    if port and 1 <= int(port) <= 65535 and int(cfg.get("port") or 9876) != int(port):
        cfg["port"] = int(port)
        changed = True
    if changed:
        save_pc_config(base_dir, cfg)
    _invalidate_pc_status_cache()
    return {"ok": True, "host": ip, "previous_host": old_host, "updated": changed}


def _pc_req_once(host: str, port: int, tok: str, method: str, endpoint: str, payload=None, timeout: int = 8) -> dict:
    url = f"http://{host}:{port}{endpoint}"
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    hdrs = {"X-Agent-Token": tok}
    if data is not None:
        hdrs["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8", "ignore"))


def _pc_req(cfg: dict, method: str, endpoint: str, payload=None, timeout: int = 8, base_dir: str = "") -> dict:
    host = (cfg.get("host") or "").strip()
    port = int(cfg.get("port") or 9876)
    tok = (cfg.get("token") or "").strip()
    if not tok or (not host and not base_dir):
        raise RuntimeError("尚未配置电脑 Agent 连接信息")
    if host:
        try:
            return _pc_req_once(host, port, tok, method, endpoint, payload=payload, timeout=timeout)
        except urllib.error.HTTPError:
            raise
        except (urllib.error.URLError, OSError, TimeoutError):
            if not base_dir:
                raise
    else:
        if not base_dir:
            raise RuntimeError("尚未配置电脑 Agent 连接信息")

    new_host = _discover_pc_ip(base_dir, cfg, failed_host=host)
    if new_host:
        return _pc_req_once(new_host, port, tok, method, endpoint, payload=payload, timeout=timeout)
    raise RuntimeError(f"无法连接电脑 Agent ({host or '未配置'}:{port})")


def get_pc_status(base_dir: str) -> dict:
    now = time.monotonic()
    with _pc_status_lock:
        if _pc_status_cache["data"] is not None and now < _pc_status_cache["ts"]:
            return dict(_pc_status_cache["data"])
    cfg = load_pc_config(base_dir)
    pub = {
        "name": cfg.get("name") or "我的电脑",
        "configured": bool((cfg.get("host") or cfg.get("mac")) and cfg.get("token")),
        "has_mac": bool(cfg.get("mac")),
    }
    if not pub["configured"]:
        res = {**pub, "online": False, "error": "尚未配置电脑远程 Agent"}
    else:
        try:
            st = _pc_req(cfg, "GET", "/status", timeout=1.5, base_dir=base_dir)
            res = {**pub, "host": cfg.get("host") or "", **st, "online": True}
        except Exception:
            res = {**pub, "host": cfg.get("host") or "", "online": False, "error": "电脑当前离线或已休眠（可点击 WOL 远程开机）"}
    with _pc_status_lock:
        _pc_status_cache["ts"] = time.monotonic() + 3.0
        _pc_status_cache["data"] = dict(res)
    return res


def pc_remote_action(base_dir: str, action_type: str, params: dict = None, lan_ip: str = "") -> dict:
    _invalidate_pc_status_cache()
    cfg = load_pc_config(base_dir)
    params = params or {}
    act = (action_type or "").strip().lower()

    if act == "wol":
        mac = (params.get("mac") or cfg.get("mac") or "").strip()
        if not mac:
            raise RuntimeError("尚未配置电脑网卡 MAC 地址")
        import fun_features
        res = fun_features.wake_wol_device(base_dir, mac=mac, lan_ip=lan_ip)
        return {"ok": True, "message": f"已发送 WOL 魔术包唤醒电脑 ({res.get('mac')})，上线后将自动校准内网 IP"}

    if act == "power":
        return _pc_req(cfg, "POST", "/power", {
            "action": params.get("action") or "",
            "minutes": int(params.get("minutes") or 0),
        }, timeout=8, base_dir=base_dir)

    if act == "volume":
        payload = {}
        if "level" in params and params["level"] is not None:
            payload["level"] = int(params["level"])
        if "mute" in params:
            payload["mute"] = params["mute"]
        return _pc_req(cfg, "POST", "/volume", payload, timeout=6, base_dir=base_dir)

    if act == "open_url":
        return _pc_req(cfg, "POST", "/open_url", {"url": str(params.get("url") or "")}, timeout=6, base_dir=base_dir)

    if act == "clipboard":
        return _pc_req(cfg, "POST", "/clipboard", {"text": str(params.get("text") or "")}, timeout=6, base_dir=base_dir)

    if act == "exec":
        return _pc_req(cfg, "POST", "/exec", {"cmd": str(params.get("cmd") or "")}, timeout=24, base_dir=base_dir)

    raise ValueError(f"不支持的电脑操作类型: {act}")


def mint_pc_rdp_token(base_dir: str, params: dict = None) -> dict:
    cfg = load_pc_config(base_dir)
    host = (cfg.get("host") or "").strip()
    rdp_port = int(cfg.get("rdp_bridge_port") or 9877)
    tok = (cfg.get("token") or "").strip()
    if not tok or (not host and not cfg.get("mac")):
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
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")

    def _mint_at(target_host: str) -> dict:
        url = f"http://{target_host}:{rdp_port}/mint"
        req = urllib.request.Request(
            url,
            data=data,
            headers={"X-Agent-Token": tok, "Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=8) as r:
            return json.loads(r.read().decode("utf-8", "ignore"))

    if host:
        try:
            return _mint_at(host)
        except urllib.error.HTTPError:
            raise
        except (urllib.error.URLError, OSError, TimeoutError):
            pass

    new_host = _discover_pc_ip(base_dir, cfg, failed_host=host)
    if new_host:
        return _mint_at(new_host)
    raise RuntimeError(f"无法连接电脑 RDP 桥接服务 ({host or '未配置'}:{rdp_port})")


def mint_pc_cast_ticket(base_dir: str) -> dict:
    """Mint a short-lived LAN WebRTC cast ticket from Fedora pc_agent.py for direct TV->PC streaming."""
    cfg = load_pc_config(base_dir)
    if not (cfg.get("token") or "").strip():
        raise RuntimeError("尚未配置电脑 Agent 连接信息")
    res = _pc_req(cfg, "POST", "/cast/ticket", {}, timeout=6, base_dir=base_dir)
    # Reload config in case _pc_req auto-discovered an updated LAN IP
    cfg2 = load_pc_config(base_dir)
    host = (cfg2.get("host") or cfg.get("host") or "").strip()
    port = int(cfg2.get("port") or cfg.get("port") or 9876)
    res["cast_base"] = f"http://{host}:{port}"
    res["host"] = host
    res["port"] = port
    return res


# ==============================================================================
#  NovaNAS 备忘录 / 记事本 (Memos)
# ==============================================================================

_MEMOS_LOCK = threading.Lock()
_MEMO_STREAMS_LOCK = threading.Lock()
_MEMO_SUBSCRIBERS: dict = {}
_DEFAULT_MEMO_FOLDERS = ["生活", "工作", "灵感", "清单"]
_VALID_MEMO_COLORS = {"default", "gold", "rose", "emerald", "sky", "violet"}


def _memo_online_count(memo_id: str) -> int:
    with _MEMO_STREAMS_LOCK:
        return len(_MEMO_SUBSCRIBERS.get(memo_id) or ())


def publish_memo_event(memo_id: str, event: dict) -> None:
    if not memo_id:
        return
    with _MEMO_STREAMS_LOCK:
        subs = list(_MEMO_SUBSCRIBERS.get(memo_id) or ())
        online = len(subs)
    if not subs:
        return
    payload = dict(event)
    payload["id"] = memo_id
    payload["online"] = online
    for q in subs:
        try:
            q.put_nowait(payload)
        except queue.Full:
            try:
                q.get_nowait()
                q.put_nowait(payload)
            except Exception:
                pass


def subscribe_memo_stream(memo_id: str) -> queue.Queue:
    q: queue.Queue = queue.Queue(maxsize=32)
    with _MEMO_STREAMS_LOCK:
        _MEMO_SUBSCRIBERS.setdefault(memo_id, set()).add(q)
    publish_memo_event(memo_id, {"type": "presence"})
    return q


def unsubscribe_memo_stream(memo_id: str, q: queue.Queue) -> None:
    with _MEMO_STREAMS_LOCK:
        subs = _MEMO_SUBSCRIBERS.get(memo_id)
        if subs:
            subs.discard(q)
            if not subs:
                _MEMO_SUBSCRIBERS.pop(memo_id, None)
    publish_memo_event(memo_id, {"type": "presence"})


def _memos_path(base_dir: str) -> str:
    return os.path.join(base_dir, "memos_data.json")


def _read_memo_store(path: str) -> dict:
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    if (not isinstance(data, dict) or not isinstance(data.get("memos"), list)
            or not all(isinstance(m, dict) and isinstance(m.get("id"), str) for m in data["memos"])
            or not isinstance(data.get("folders", []), list)):
        raise ValueError("备忘录文件格式异常")
    data.setdefault("folders", list(_DEFAULT_MEMO_FOLDERS))
    return data


def _load_memos_raw(base_dir: str) -> dict:
    p = _memos_path(base_dir)
    try:
        return _read_memo_store(p)
    except FileNotFoundError:
        if os.path.exists(p + ".bak"):
            raise ValueError("备忘录主文件缺失，请从 memos_data.json.bak 恢复")
    except (ValueError, OSError) as exc:
        raise ValueError("备忘录读取失败，原文件已保留。请检查文件或从最近的 .bak 备份恢复") from exc
    now = int(time.time())
    return {
        "folders": list(_DEFAULT_MEMO_FOLDERS),
        "memos": [
            {
                "id": "m_welcome",
                "title": "欢迎使用 NovaNAS 备忘录",
                "content": (
                    "这里是你的私有云备忘录，所有数据安全保存在本机 NAS 中，手机与电脑随时同步。\n\n"
                    "## 常用技巧\n"
                    "- [x] 支持 **Markdown** 排版与实时预览\n"
                    "- [ ] 预览模式下可直接点击勾选待办事项\n"
                    "- [ ] 输入 `#标签` 自动归类，支持全文秒搜\n"
                    "- [ ] 支持置顶、多色标注、导出 `.md` 与回收站防误删\n\n"
                    "> 提示：编辑内容会自动保存（也支持 `Ctrl + S` 立即保存）。"
                ),
                "folder": "灵感",
                "tags": ["指南"],
                "color": "gold",
                "pinned": True,
                "trashed": False,
                "created_at": now,
                "updated_at": now,
            }
        ],
    }


def _write_memo_file(path: str, data: dict) -> None:
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def _save_memos_raw(base_dir: str, data: dict) -> None:
    path = _memos_path(base_dir)
    if os.path.exists(path):
        previous = _read_memo_store(path)
        _write_memo_file(path + ".bak", previous)
    else:
        _write_memo_file(path + ".bak", data)
    _write_memo_file(path, data)


def _memo_checklist_counts(content: str) -> tuple:
    total = 0
    done = 0
    for ln in (content or "").splitlines():
        s = ln.lstrip()
        if s.startswith(("- [ ] ", "* [ ] ", "- [ ]", "* [ ]")):
            total += 1
        elif s.startswith(("- [x] ", "- [X] ", "* [x] ", "* [X] ", "- [x]", "- [X]", "* [x]", "* [X]")):
            total += 1
            done += 1
    return done, total


def _extract_inline_tags(content: str) -> list:
    found = re.findall(r"(?:^|[\s，。；、])#([\u4e00-\u9fa5A-Za-z0-9_-]{1,20})", content or "")
    out = []
    seen = set()
    for t in found:
        if t not in seen:
            seen.add(t)
            out.append(t)
    return out


def _build_memos_response(data: dict) -> dict:
    memos = data.get("memos") or []
    folders = list(data.get("folders") or _DEFAULT_MEMO_FOLDERS)
    enriched = []
    stats = {"total": 0, "pinned": 0, "todo": 0, "trashed": 0}
    for m in memos:
        if not isinstance(m, dict):
            continue
        done, total = _memo_checklist_counts(m.get("content", ""))
        item = dict(m)
        item["todo_done"] = done
        item["todo_total"] = total
        enriched.append(item)
        if item.get("trashed"):
            stats["trashed"] += 1
        else:
            stats["total"] += 1
            if item.get("pinned"):
                stats["pinned"] += 1
            if total > 0 and done < total:
                stats["todo"] += 1
    enriched.sort(key=lambda x: (1 if (x.get("pinned") and not x.get("trashed")) else 0, int(x.get("updated_at") or 0)), reverse=True)
    return {"memos": enriched, "folders": folders, "stats": stats}


def list_memos(base_dir: str) -> dict:
    with _MEMOS_LOCK:
        data = _load_memos_raw(base_dir)
        return _build_memos_response(data)


def save_memo(base_dir: str, payload: dict) -> dict:
    with _MEMOS_LOCK:
        data = _load_memos_raw(base_dir)
        memos = data.get("memos") or []
        folders = data.get("folders") or list(_DEFAULT_MEMO_FOLDERS)

        mid = str(payload.get("id") or "").strip()
        title = str(payload.get("title") or "").strip()
        content = str(payload.get("content") or "")
        folder = str(payload.get("folder") or "").strip() or (folders[0] if folders else "生活")
        if folder not in folders:
            folders.append(folder)
            data["folders"] = folders
        color = str(payload.get("color") or "default").strip().lower()
        if color not in _VALID_MEMO_COLORS:
            color = "default"

        raw_tags = payload.get("tags")
        tags = []
        seen = set()
        if isinstance(raw_tags, list):
            for t in raw_tags:
                ts = str(t).strip().lstrip("#")[:20]
                if ts and ts not in seen:
                    seen.add(ts)
                    tags.append(ts)
        for t in _extract_inline_tags(content):
            if t not in seen:
                seen.add(t)
                tags.append(t)

        if not title:
            for ln in content.splitlines():
                s = re.sub(r"^[#>\-*+\s\[\]xX]+", "", ln).strip()
                if s:
                    title = s[:48]
                    break
        if not title:
            title = "无标题备忘录"

        now = int(time.time())
        target = None
        if mid:
            for m in memos:
                if m.get("id") == mid:
                    target = m
                    break

        if target is not None:
            target["title"] = title[:120]
            target["content"] = content
            target["folder"] = folder
            target["tags"] = tags[:12]
            target["color"] = color
            if "kind" in payload:
                k = str(payload.get("kind") or "doc").strip().lower()
                target["kind"] = "canvas" if k == "canvas" else "doc"
            if "canvas" in payload and isinstance(payload.get("canvas"), dict):
                target["canvas"] = payload["canvas"]
            if "pinned" in payload:
                target["pinned"] = bool(payload.get("pinned"))
            if "trashed" in payload:
                target["trashed"] = bool(payload.get("trashed"))
            target["updated_at"] = now
            target["rev"] = int(target.get("rev") or 0) + 1
            saved = dict(target)
        else:
            new_id = f"m_{now}_{secrets.token_hex(3)}"
            k = str(payload.get("kind") or "doc").strip().lower()
            kind = "canvas" if k == "canvas" else "doc"
            canvas_obj = payload.get("canvas") if isinstance(payload.get("canvas"), dict) else (
                {"viewport": {"x": 0, "y": 0, "zoom": 1}, "nodes": []} if kind == "canvas" else None
            )
            saved = {
                "id": new_id,
                "kind": kind,
                "title": title[:120],
                "content": content,
                "folder": folder,
                "tags": tags[:12],
                "color": color,
                "pinned": bool(payload.get("pinned", False)),
                "trashed": False,
                "created_at": now,
                "updated_at": now,
                "rev": 1,
            }
            if canvas_obj is not None:
                saved["canvas"] = canvas_obj
            memos.insert(0, saved)
            data["memos"] = memos

        _save_memos_raw(base_dir, data)
        res = _build_memos_response(data)
        res["memo"] = saved
    publish_memo_event(saved["id"], {
        "type": "update",
        "client_id": str(payload.get("client_id") or ""),
        "rev": int(saved.get("rev") or 1),
        "title": saved.get("title") or "",
        "content": saved.get("content") or "",
        "kind": saved.get("kind") or "doc",
        "canvas": saved.get("canvas") if saved.get("kind") == "canvas" else None,
        "updated_at": saved.get("updated_at") or now,
        "share_writable": bool(saved.get("share_writable", False)),
    })
    return res


def append_book_memo_excerpt(base_dir: str, payload: dict) -> dict:
    """Append a selected book excerpt to '<book_title>-读书摘要' under folder '读书' (auto-creating if absent)."""
    from urllib.parse import urlencode

    quote = str(payload.get("quote") or "").strip()
    if not quote:
        raise ValueError("缺少选中的摘录内容")
    book_id = str(payload.get("id") or payload.get("book_id") or "").strip()
    book_title = str(payload.get("book_title") or payload.get("title") or "").strip() or "未命名书籍"
    author = str(payload.get("author") or "").strip()
    chapter_title = str(payload.get("chapter_title") or "").strip()
    page_label = str(payload.get("page_label") or "").strip()
    note = str(payload.get("note") or "").strip()
    folder = str(payload.get("folder") or "读书").strip() or "读书"

    fmt = str(payload.get("format") or "").strip().lower()
    chapter = payload.get("chapter")
    page = payload.get("page")
    scroll_pct = payload.get("scroll_pct")

    params = {}
    if book_id:
        params["id"] = book_id
    if fmt == "pdf":
        if page is not None:
            try:
                params["page"] = str(max(1, int(page)))
            except (TypeError, ValueError):
                pass
    else:
        if chapter is not None:
            try:
                params["ch"] = str(max(0, int(chapter)))
            except (TypeError, ValueError):
                pass
        if scroll_pct is not None:
            try:
                params["sp"] = f"{max(0.0, min(100.0, float(scroll_pct))):.2f}"
            except (TypeError, ValueError):
                pass
        snippet = re.sub(r"\s+", " ", quote).strip()[:24]
        if snippet:
            params["q"] = snippet

    loc_parts = []
    if chapter_title:
        loc_parts.append(chapter_title)
    elif fmt != "pdf" and chapter is not None:
        try:
            loc_parts.append(f"第 {int(chapter) + 1} 章")
        except (TypeError, ValueError):
            pass
    if page_label:
        loc_parts.append(page_label)
    elif fmt == "pdf" and page is not None:
        try:
            loc_parts.append(f"第 {int(page)} 页")
        except (TypeError, ValueError):
            pass
    loc_label = " · ".join(loc_parts) or "原文位置"
    link_url = f"#novanas-book?{urlencode(params)}" if params else ""

    now = int(time.time())
    ts_str = time.strftime("%Y-%m-%d %H:%M", time.localtime(now))
    quoted_lines = "\n".join(f"> {ln}" for ln in quote.splitlines() if ln.strip()) or f"> {quote}"
    heading = f"### [{loc_label} ↗]({link_url}) · {ts_str}" if link_url else f"### {loc_label} · {ts_str}"
    entry_lines = [heading, quoted_lines]
    if note:
        entry_lines.append("")
        entry_lines.append(f"**批注**：{note}")
    entry_block = "\n".join(entry_lines)

    canonical_title = f"{book_title}-读书摘要"[:120]
    alt_title = f"【{book_title}-读书摘要】"[:120]

    with _MEMOS_LOCK:
        data = _load_memos_raw(base_dir)
        memos = data.get("memos") or []
        folders = data.get("folders") or list(_DEFAULT_MEMO_FOLDERS)
        if folder not in folders:
            folders.append(folder)
            data["folders"] = folders

        target = None
        for m in memos:
            if not isinstance(m, dict) or m.get("trashed"):
                continue
            mt = str(m.get("title") or "").strip()
            if mt in (canonical_title, alt_title):
                target = m
                break

        created = False
        if target is not None:
            existing = str(target.get("content") or "").rstrip()
            target["content"] = f"{existing}\n\n{entry_block}\n" if existing else f"{entry_block}\n"
            tags = list(target.get("tags") or [])
            if "读书摘要" not in tags:
                tags.append("读书摘要")
            target["tags"] = tags[:12]
            target["updated_at"] = now
            target["rev"] = int(target.get("rev") or 0) + 1
            saved = dict(target)
        else:
            created = True
            header_lines = [f"# {book_title} · 读书摘要"]
            if author:
                header_lines.append(f"> 作者：{author}")
            header_lines.extend(["", "---", "", entry_block, ""])
            new_id = f"m_{now}_{secrets.token_hex(3)}"
            saved = {
                "id": new_id,
                "kind": "doc",
                "title": canonical_title,
                "content": "\n".join(header_lines),
                "folder": folder,
                "tags": ["读书摘要"],
                "color": "default",
                "pinned": False,
                "trashed": False,
                "created_at": now,
                "updated_at": now,
                "rev": 1,
            }
            memos.insert(0, saved)
            data["memos"] = memos

        _save_memos_raw(base_dir, data)

    publish_memo_event(saved["id"], {
        "type": "update",
        "client_id": "book-reader",
        "rev": int(saved.get("rev") or 1),
        "title": saved.get("title") or "",
        "content": saved.get("content") or "",
        "kind": saved.get("kind") or "doc",
        "canvas": None,
        "updated_at": saved.get("updated_at") or now,
        "share_writable": bool(saved.get("share_writable", False)),
    })
    return {
        "ok": True,
        "created": created,
        "memo": saved,
        "memo_id": saved["id"],
        "memo_title": saved["title"],
        "folder": saved["folder"],
    }


def memo_action(base_dir: str, payload: dict) -> dict:
    with _MEMOS_LOCK:
        data = _load_memos_raw(base_dir)
        memos = data.get("memos") or []
        act = str(payload.get("action") or "").strip().lower()
        mid = str(payload.get("id") or "").strip()
        now = int(time.time())

        if act == "empty_trash":
            data["memos"] = [m for m in memos if not m.get("trashed")]
            _save_memos_raw(base_dir, data)
            return _build_memos_response(data)

        idx = -1
        for i, m in enumerate(memos):
            if m.get("id") == mid:
                idx = i
                break
        if idx < 0:
            raise ValueError("未找到该条备忘录")

        m = memos[idx]
        if act == "pin":
            m["pinned"] = True
            m["updated_at"] = now
        elif act == "unpin":
            m["pinned"] = False
            m["updated_at"] = now
        elif act == "trash":
            m["trashed"] = True
            m["pinned"] = False
            m["updated_at"] = now
        elif act == "restore":
            m["trashed"] = False
            m["updated_at"] = now
        elif act == "delete":
            memos.pop(idx)
        elif act == "color":
            c = str(payload.get("color") or "default").strip().lower()
            m["color"] = c if c in _VALID_MEMO_COLORS else "default"
            m["updated_at"] = now
        elif act == "folder":
            fld = str(payload.get("folder") or "").strip()
            if fld:
                if fld not in data["folders"]:
                    data["folders"].append(fld)
                m["folder"] = fld
                m["updated_at"] = now
        elif act == "duplicate":
            cp = dict(m)
            cp["id"] = f"m_{now}_{secrets.token_hex(3)}"
            cp["title"] = f"{m.get('title') or '备忘录'} (副本)"[:120]
            cp["pinned"] = False
            cp["trashed"] = False
            cp["created_at"] = now
            cp["updated_at"] = now
            memos.insert(0, cp)
            _save_memos_raw(base_dir, data)
            res = _build_memos_response(data)
            res["memo"] = cp
            return res
        else:
            raise ValueError(f"不支持的操作: {act}")

        _save_memos_raw(base_dir, data)
        res = _build_memos_response(data)
        if act != "delete":
            res["memo"] = m
        return res


def memo_folder_action(base_dir: str, payload: dict) -> dict:
    with _MEMOS_LOCK:
        data = _load_memos_raw(base_dir)
        folders = list(data.get("folders") or _DEFAULT_MEMO_FOLDERS)
        act = str(payload.get("action") or "add").strip().lower()
        name = str(payload.get("name") or "").strip()[:16]
        if not name:
            raise ValueError("分类名称不能为空")
        if act == "add":
            if name not in folders:
                folders.append(name)
            data["folders"] = folders
        elif act == "delete":
            if len(folders) <= 1:
                raise ValueError("至少需要保留一个分类")
            folders = [f for f in folders if f != name]
            fallback = folders[0]
            for m in data.get("memos") or []:
                if m.get("folder") == name:
                    m["folder"] = fallback
            data["folders"] = folders
        else:
            raise ValueError("未知分类操作")
        _save_memos_raw(base_dir, data)
        return _build_memos_response(data)


def memo_share_action(base_dir: str, payload: dict) -> dict:
    with _MEMOS_LOCK:
        data = _load_memos_raw(base_dir)
        memos = data.get("memos") or []
        mid = str(payload.get("id") or "").strip()
        act = str(payload.get("action") or "create").strip().lower()
        target = None
        for m in memos:
            if m.get("id") == mid:
                target = m
                break
        if target is None:
            raise ValueError("未找到该条备忘录")

        if act == "revoke":
            target.pop("share_token", None)
            target.pop("share_expires_at", None)
            target.pop("share_writable", None)
        else:
            hours = int(payload.get("hours") if payload.get("hours") is not None else 168)
            tok = str(target.get("share_token") or "").strip()
            if not tok or bool(payload.get("regenerate")):
                tok = secrets.token_urlsafe(12)
            target["share_token"] = tok
            target["share_expires_at"] = (int(time.time()) + hours * 3600) if hours > 0 else 0
            if "writable" in payload:
                target["share_writable"] = bool(payload.get("writable"))
            else:
                target["share_writable"] = bool(target.get("share_writable", False))
        _save_memos_raw(base_dir, data)
        res = _build_memos_response(data)
        res["memo"] = dict(target)
        ev_id = target["id"]
        ev_payload = (
            {"type": "revoked"}
            if act == "revoke"
            else {"type": "perm", "share_writable": bool(target.get("share_writable", False))}
        )
    publish_memo_event(ev_id, ev_payload)
    return res


def save_shared_memo_edit(base_dir: str, token: str, payload: dict) -> dict:
    tok = str(token or "").strip()
    if not tok:
        raise LookupError("分享链接无效")
    with _MEMOS_LOCK:
        data = _load_memos_raw(base_dir)
        now = time.time()
        target = None
        for m in data.get("memos") or []:
            st = str(m.get("share_token") or "")
            if st and hmac.compare_digest(st, tok):
                if m.get("trashed"):
                    raise LookupError("该备忘录已删除")
                exp = int(m.get("share_expires_at") or 0)
                if exp > 0 and now > exp:
                    raise LookupError("该分享链接已过期")
                if not bool(m.get("share_writable", False)):
                    raise PermissionError("该分享链接为只读模式，不允许写入修改")
                target = m
                break
        if target is None:
            raise LookupError("分享链接不存在或已撤销")

        if "title" in payload:
            t = str(payload.get("title") or "").strip()[:120]
            target["title"] = t or target.get("title") or "无标题备忘录"
        if "content" in payload:
            c = str(payload.get("content") or "")
            if len(c) > 250000:
                raise ValueError("正文内容过长（上限 250KB）")
            target["content"] = c
            tags = list(target.get("tags") or [])
            seen = set(tags)
            for tg in _extract_inline_tags(c):
                if tg not in seen and len(tags) < 12:
                    seen.add(tg)
                    tags.append(tg)
            target["tags"] = tags
        target["updated_at"] = int(now)
        target["rev"] = int(target.get("rev") or 0) + 1
        _save_memos_raw(base_dir, data)
        ev_id = target["id"]
        ev_data = {
            "type": "update",
            "client_id": str(payload.get("client_id") or ""),
            "rev": target["rev"],
            "title": target.get("title") or "",
            "content": target.get("content") or "",
            "kind": target.get("kind") or "doc",
            "updated_at": target["updated_at"],
            "share_writable": True,
        }
        out_res = {
            "ok": True,
            "title": target.get("title") or "",
            "updated_at": target["updated_at"],
            "rev": target["rev"],
        }
    publish_memo_event(ev_id, ev_data)
    return out_res


def get_shared_memo(base_dir: str, token: str):
    tok = str(token or "").strip()
    if not tok:
        return None
    with _MEMOS_LOCK:
        data = _load_memos_raw(base_dir)
        now = time.time()
        for m in data.get("memos") or []:
            st = str(m.get("share_token") or "")
            if st and hmac.compare_digest(st, tok):
                if m.get("trashed"):
                    return None
                exp = int(m.get("share_expires_at") or 0)
                if exp > 0 and now > exp:
                    return None
                return dict(m)
    return None


def _esc_html(s: str) -> str:
    return (
        str(s or "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


_SHARE_TEMPLATE_PATH = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "static", "share", "memo-share.html"
)
_SHARE_TEMPLATE_CACHE = {"mtime_ns": None, "text": None}
_SHARE_TEMPLATE_LOCK = threading.Lock()


def _load_share_memo_template() -> str:
    """Load static/share/memo-share.html with mtime-based in-memory caching."""
    try:
        st = os.stat(_SHARE_TEMPLATE_PATH)
    except OSError:
        return ""
    mtime_ns = getattr(st, "st_mtime_ns", int(st.st_mtime * 1e9))
    with _SHARE_TEMPLATE_LOCK:
        if _SHARE_TEMPLATE_CACHE["mtime_ns"] == mtime_ns and _SHARE_TEMPLATE_CACHE["text"] is not None:
            return _SHARE_TEMPLATE_CACHE["text"]
        try:
            with open(_SHARE_TEMPLATE_PATH, "r", encoding="utf-8") as f:
                text = f.read()
        except OSError:
            return ""
        _SHARE_TEMPLATE_CACHE["mtime_ns"] = mtime_ns
        _SHARE_TEMPLATE_CACHE["text"] = text
        return text


def render_shared_memo_html(memo: dict, token: str) -> str:
    title = _esc_html(memo.get("title") or "无标题备忘录")
    folder = _esc_html(memo.get("folder") or "")
    tags = memo.get("tags") or []
    upd = int(memo.get("updated_at") or 0)
    upd_str = datetime.datetime.fromtimestamp(upd).strftime("%Y-%m-%d %H:%M") if upd else ""
    exp = int(memo.get("share_expires_at") or 0)
    exp_str = f"有效期至 {datetime.datetime.fromtimestamp(exp).strftime('%Y-%m-%d %H:%M')}" if exp > 0 else "永久有效"

    def _inline(text: str) -> str:
        # Handle images ![alt](url) before escaping
        def _img_sub(match):
            raw_alt = match.group(1) or ""
            width_style = ""
            m_w = re.match(r"^(.*?)\|(\d{2,4}%?)$", raw_alt.strip())
            if m_w:
                raw_alt = m_w.group(1).strip()
                w_val = m_w.group(2)
                width_style = f' style="width:{w_val if w_val.endswith("%") else w_val + "px"};max-width:100%;"'
            alt = _esc_html(raw_alt)
            raw_u = match.group(2).strip()
            if raw_u.startswith("/api/files/raw?path="):
                q_part = raw_u.split("?path=", 1)[1]
                src = f"/m/{urllib.parse.quote(token, safe='')}/img?path={q_part}"
            elif raw_u.startswith(("http://", "https://")):
                src = _esc_html(raw_u)
            else:
                return _esc_html(match.group(0))
            return f'<img class="memo-img" src="{src}" alt="{alt}"{width_style} loading="lazy" />'

        parts = re.split(r"(!\[[^\]]*\]\([^)]+\))", text)
        rendered = []
        for p in parts:
            if re.match(r"^!\[[^\]]*\]\([^)]+\)$", p):
                rendered.append(re.sub(r"^!\[([^\]]*)\]\(([^)]+)\)$", _img_sub, p))
            else:
                h = _esc_html(p)
                h = re.sub(r"`([^`]+)`", r"<code>\1</code>", h)
                h = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", h)
                h = re.sub(r"~~([^~]+)~~", r"<del>\1</del>", h)
                h = re.sub(r"(?<!\*)\*([^*]+)\*(?!\*)", r"<em>\1</em>", h)
                h = re.sub(r"\[([^\]]+)\]\((https?://[^\s)]+)\)", r'<a href="\2" target="_blank" rel="noopener">\1</a>', h)
                rendered.append(h)
        return "".join(rendered)

    lines = str(memo.get("content") or "").splitlines()
    out = []
    in_code = False
    code_buf = []
    in_ul = False
    in_ol = False

    def _close_lists():
        nonlocal in_ul, in_ol
        if in_ul:
            out.append("</ul>")
            in_ul = False
        if in_ol:
            out.append("</ol>")
            in_ol = False

    for raw in lines:
        if raw.strip().startswith("```"):
            _close_lists()
            if not in_code:
                in_code = True
                code_buf = []
            else:
                out.append(f"<pre><code>{_esc_html(chr(10).join(code_buf))}</code></pre>")
                in_code = False
            continue
        if in_code:
            code_buf.append(raw)
            continue
        tr = raw.strip()
        if not tr:
            _close_lists()
            continue
        if re.match(r"^([-*_]){3,}$", tr):
            _close_lists()
            out.append("<hr/>")
            continue
        m_h = re.match(r"^(#{1,3})\s+(.+)$", raw)
        if m_h:
            _close_lists()
            lv = len(m_h.group(1))
            out.append(f"<h{lv}>{_inline(m_h.group(2))}</h{lv}>")
            continue
        m_q = re.match(r"^>\s?(.*)$", raw)
        if m_q:
            _close_lists()
            out.append(f"<blockquote>{_inline(m_q.group(1))}</blockquote>")
            continue
        m_td = re.match(r"^\s*[-*]\s+\[([ xX])\]\s*(.*)$", raw)
        if m_td:
            if in_ol:
                out.append("</ol>")
                in_ol = False
            if not in_ul:
                out.append("<ul>")
                in_ul = True
            done = m_td.group(1).lower() == "x"
            mark = "☑" if done else "☐"
            cls = "todo done" if done else "todo"
            out.append(f'<li class="{cls}"><span class="box">{mark}</span><span>{_inline(m_td.group(2))}</span></li>')
            continue
        m_ul = re.match(r"^\s*[-*+]\s+(.+)$", raw)
        if m_ul:
            if in_ol:
                out.append("</ol>")
                in_ol = False
            if not in_ul:
                out.append("<ul>")
                in_ul = True
            out.append(f"<li>{_inline(m_ul.group(1))}</li>")
            continue
        m_ol = re.match(r"^\s*\d+\.\s+(.+)$", raw)
        if m_ol:
            if in_ul:
                out.append("</ul>")
                in_ul = False
            if not in_ol:
                out.append("<ol>")
                in_ol = True
            out.append(f"<li>{_inline(m_ol.group(1))}</li>")
            continue
        _close_lists()
        out.append(f"<p>{_inline(raw)}</p>")
    if in_code:
        out.append(f"<pre><code>{_esc_html(chr(10).join(code_buf))}</code></pre>")
    _close_lists()

    body_html = "\n".join(out) or "<p style='opacity:.5'>暂无内容</p>"
    if memo.get("kind") == "canvas" and isinstance(memo.get("canvas"), dict):
        nodes = memo["canvas"].get("nodes") or []
        if nodes:
            min_x = min(float(n.get("x", 0)) for n in nodes)
            min_y = min(float(n.get("y", 0)) for n in nodes)
            max_x = max(float(n.get("x", 0)) + float(n.get("w", 280)) for n in nodes)
            max_y = max(float(n.get("y", 0)) + float(n.get("h", 180)) for n in nodes)
            bw = max(680, int(max_x - min_x + 80))
            bh = max(420, int(max_y - min_y + 80))
            node_parts = []
            for n in sorted(nodes, key=lambda item: int(item.get("z", 1))):
                nx = int(float(n.get("x", 0)) - min_x + 30)
                ny = int(float(n.get("y", 0)) - min_y + 30)
                nw = max(80, int(float(n.get("w", 260))))
                nz = int(n.get("z", 1))
                if n.get("type") == "image" and n.get("url"):
                    u = str(n["url"]).strip()
                    if u.startswith("/api/files/raw?path="):
                        src = f"/m/{urllib.parse.quote(token, safe='')}/img?path={u.split('?path=', 1)[1]}"
                    else:
                        src = _esc_html(u)
                    node_parts.append(
                        f'<div style="position:absolute;left:{nx}px;top:{ny}px;width:{nw}px;z-index:{nz};">'
                        f'<img class="memo-img" style="margin:0;width:100%;" src="{src}" alt="" loading="lazy"/></div>'
                    )
                else:
                    nh = max(60, int(float(n.get("h", 140))))
                    txt = _inline(str(n.get("text") or "")).replace("\n", "<br/>")
                    node_parts.append(
                        f'<div style="position:absolute;left:{nx}px;top:{ny}px;width:{nw}px;min-height:{nh}px;z-index:{nz};'
                        f'padding:12px 14px;border-radius:14px;background:rgba(24,27,36,.9);border:1px solid rgba(212,180,131,.28);box-sizing:border-box;">'
                        f'{txt}</div>'
                    )
            body_html = f'<div style="position:relative;width:100%;overflow:auto;"><div style="position:relative;width:{bw}px;height:{bh}px;">{"".join(node_parts)}</div></div>'

    tags_html = "".join(f'<span class="tag">#{_esc_html(t)}</span>' for t in tags)
    tags_html = "".join(f'<span class="tag">#{_esc_html(t)}</span>' for t in tags)
    writable = bool(memo.get("share_writable", False)) and memo.get("kind") != "canvas"
    is_canvas = memo.get("kind") == "canvas"
    perm_label = "协作编辑" if writable else "只读"
    perm_cls = "perm-tag is-w" if writable else "perm-tag"
    tok_enc = urllib.parse.quote(token, safe="")
    save_api_url = f"/m/{tok_enc}/save"
    stream_api_url = f"/m/{tok_enc}/stream"

    ro_meta_html = (
        (f'<span class="meta-item">{folder}</span><span class="meta-sep">·</span>' if folder else "")
        + (f'<span class="meta-item">更新于 {upd_str}</span><span class="meta-sep">·</span>' if upd_str else "")
        + f'<span class="meta-item">{exp_str}</span>'
        + tags_html
    )

    top_actions_html = (
        '<div id="sh-edit-bar" class="nav-acts' + ("" if writable else " hidden") + '">'
        '<span id="sh-status" class="sync-txt">已同步</span>'
        '<button type="button" id="btn-sh-raw" class="nav-btn">源码</button>'
        '<button type="button" id="btn-sh-save" class="nav-btn accent">保存</button>'
        "</div>"
    ) if not is_canvas else ""

    edit_area_html = (
        '<div id="sh-live-wrap" class="sh-live-wrap' + ("" if writable else " hidden") + '">'
        f'<input id="sh-title-inp" class="doc-title-inp" type="text" value="{title}" placeholder="无标题" />'
        f'<div class="doc-meta-row">{ro_meta_html}</div>'
        '<div class="doc-divider"></div>'
        '<div id="sh-editor" class="doc-editor" contenteditable="true" spellcheck="false" data-placeholder="开始书写… 支持直接粘贴 Markdown、代码块与 $LaTeX$ 公式"></div>'
        '<div id="sh-raw-wrap" class="sh-editor hidden">'
        '<textarea id="sh-content-inp" class="sh-content-inp" placeholder="开始书写… 支持 Markdown 与 LaTeX 公式"></textarea>'
        "</div>"
        "</div>"
    ) if not is_canvas else ""

    boot_payload = {
        "save_url": save_api_url,
        "stream_url": stream_api_url,
        "tok_enc": tok_enc,
        "is_canvas": is_canvas,
        "writable": writable,
        "title": str(memo.get("title") or ""),
        "content": str(memo.get("content") or ""),
        "rev": int(memo.get("rev") or 0),
    }
    share_boot_json = (
        json.dumps(boot_payload, ensure_ascii=False)
        .replace("</", r"<\/")
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )

    tpl = _load_share_memo_template()
    if tpl:
        replacements = {
            "{{PAGE_TITLE}}": title,
            "{{PERM_CLS}}": perm_cls,
            "{{PERM_LABEL}}": perm_label,
            "{{TOP_ACTIONS_HTML}}": top_actions_html,
            "{{RO_HEADER_CLS}}": "hidden" if writable else "",
            "{{RO_META_HTML}}": ro_meta_html,
            "{{BODY_CLS}}": " hidden" if writable else "",
            "{{BODY_HTML}}": body_html,
            "{{EDIT_AREA_HTML}}": edit_area_html,
            "{{SHARE_BOOT_JSON}}": share_boot_json,
        }
        return re.sub(
            r"\{\{[A-Z0-9_]+\}\}",
            lambda m: replacements.get(m.group(0), m.group(0)),
            tpl,
        )

    return (
        '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"/>'
        '<meta name="viewport" content="width=device-width,initial-scale=1.0"/>'
        f"<title>{title} · NovaNAS</title></head>"
        '<body style="background:#090a0f;color:#ece8df;font-family:sans-serif;max-width:820px;margin:32px auto;padding:0 20px;">'
        f'<h1>{title}</h1><div>{ro_meta_html}</div><hr/><div class="body">{body_html}</div>'
        "</body></html>"
    )
