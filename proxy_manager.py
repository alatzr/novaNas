#!/usr/bin/env python3
"""
NovaNAS Built-in Proxy Manager (Mihomo / Clash Meta)
Zero third-party dependencies — stdlib only.
Manages the local mihomo daemon on Termux/Linux (127.0.0.1:9090 REST API,
LAN mixed proxy port 7890), subscription updates with pre-flight config validation,
group node selection, and parallel node latency testing.
"""

import json
import os
import re
import secrets
import socket
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request

HOME_DIR = os.path.expanduser("~")
MIHOMO_DIR = os.path.join(HOME_DIR, "mihomo")
MIHOMO_BIN = os.path.join(MIHOMO_DIR, "mihomo")
MIHOMO_CFG = os.path.join(MIHOMO_DIR, "config.yaml")
NAS_SH = os.path.join(HOME_DIR, "nas.sh")

OVERRIDE_KEYS = {
    "port", "socks-port", "redir-port", "tproxy-port", "mixed-port",
    "allow-lan", "bind-address", "mode", "log-level", "ipv6",
    "external-controller", "external-controller-unix", "external-ui",
    "secret", "tun", "profile", "find-process-mode", "unified-delay",
    "tcp-concurrent", "sniffer",
}


def _meta_path(base_dir: str) -> str:
    return os.path.join(base_dir, "mihomo_meta.json")


def load_meta(base_dir: str) -> dict:
    p = _meta_path(base_dir)
    data = {}
    if os.path.isfile(p):
        try:
            with open(p, "r", encoding="utf-8") as f:
                data = json.load(f) or {}
        except Exception:
            data = {}
    if not data.get("secret"):
        data["secret"] = secrets.token_urlsafe(24)
    data.setdefault("mixed_port", 7890)
    data.setdefault("controller", "127.0.0.1:9090")
    data.setdefault("mode", "rule")
    data.setdefault("sub_name", "默认订阅")
    data.setdefault("sub_url", "")
    data.setdefault("updated_at", 0)
    return data


def save_meta(base_dir: str, meta: dict) -> None:
    p = _meta_path(base_dir)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
    os.chmod(tmp, 0o600)
    os.replace(tmp, p)


def _get_lan_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("223.5.5.5", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def _mask_url(url: str) -> str:
    if not url:
        return ""
    try:
        u = urllib.parse.urlparse(url)
        return f"{u.scheme}://{u.netloc}/..."
    except Exception:
        return "已配置订阅链接"


def _mihomo_req(meta: dict, method: str, path: str, body: dict = None, timeout: float = 5.0):
    ctrl = meta.get("controller") or "127.0.0.1:9090"
    url = f"http://{ctrl}{path}"
    headers = {"Authorization": f"Bearer {meta.get('secret', '')}"}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    # Bypass any process-wide HTTP_PROXY env vars for localhost controller
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(req, timeout=timeout) as resp:
        raw = resp.read()
        if not raw:
            return {}
        return json.loads(raw.decode("utf-8", "ignore"))


def _group_sort_key(g: dict):
    name = g.get("name", "")
    cnt = len(g.get("nodes", []))
    if any(k in name for k in ("选择", "节点", "Proxy", "代理", "手动")):
        return (0, -cnt, name)
    if name == "GLOBAL":
        return (1, -cnt, name)
    if any(k in name for k in ("漏网", "Final", "Match")):
        return (2, -cnt, name)
    return (3, -cnt, name)


def _adguard_local_available() -> bool:
    if os.path.isfile("/data/adb/adguardhome/AdGuardHome"):
        return True
    try:
        with socket.create_connection(("127.0.0.1", 53), timeout=0.5):
            return True
    except Exception:
        return False


def patch_dns_for_adguard(yaml_text: str) -> str:
    """Route Mihomo dns.nameserver through local AdGuard Home (127.0.0.1:53) while preserving default-nameserver and nameserver-policy."""
    lines = yaml_text.splitlines()
    out = []
    in_dns = False
    has_dns = False
    replaced_ns = False
    skip_ns_items = False
    ns_indent = ""

    for line in lines:
        if skip_ns_items:
            stripped = line.lstrip()
            if stripped == "" or (line.startswith(ns_indent) and (stripped.startswith("-") or stripped.startswith("#"))):
                continue
            skip_ns_items = False

        if re.match(r"^dns\s*:", line):
            in_dns = True
            has_dns = True
            out.append(line)
            continue

        if in_dns and line and not line[0].isspace() and not line.startswith("#"):
            if not replaced_ns:
                out.append("  nameserver:")
                out.append("    - 127.0.0.1:53")
                replaced_ns = True
            in_dns = False

        if in_dns:
            m_ns = re.match(r"^(\s+)nameserver\s*:", line)
            if m_ns:
                ns_indent = m_ns.group(1)
                out.append(f"{ns_indent}nameserver:")
                out.append(f"{ns_indent}  - 127.0.0.1:53")
                replaced_ns = True
                skip_ns_items = True
                continue

        out.append(line)

    if in_dns and not replaced_ns:
        out.append("  nameserver:")
        out.append("    - 127.0.0.1:53")

    result = "\n".join(out)
    if not has_dns:
        result = (
            "dns:\n"
            "  enable: true\n"
            "  default-nameserver:\n"
            "    - 223.5.5.5\n"
            "    - 119.29.29.29\n"
            "  nameserver:\n"
            "    - 127.0.0.1:53\n\n"
            + result.lstrip()
        )
    return result


def build_mihomo_config(raw_yaml: str, secret: str, mixed_port: int = 7890, mode: str = "rule") -> str:
    out_lines = []
    skip_block = False
    for line in raw_yaml.splitlines():
        if skip_block:
            if line == "" or line.startswith((" ", "\t", "#")):
                continue
            skip_block = False
        m = re.match(r"^([A-Za-z0-9_-]+)\s*:", line)
        if m and m.group(1).lower() in OVERRIDE_KEYS:
            skip_block = True
            continue
        out_lines.append(line)

    safe_mode = mode if mode in ("rule", "global", "direct") else "rule"
    header = (
        f"mixed-port: {int(mixed_port)}\n"
        f"redir-port: 7892\n"
        f"allow-lan: true\n"
        f'bind-address: "*"\n'
        f"mode: {safe_mode}\n"
        f"log-level: warning\n"
        f"ipv6: false\n"
        f"external-controller: 127.0.0.1:9090\n"
        f'secret: "{secret}"\n'
        f"unified-delay: true\n"
        f"tcp-concurrent: true\n"
        f"find-process-mode: off\n"
        f"profile:\n"
        f"  store-selected: true\n"
        f"  store-fake-ip: false\n"
        f"sniffer:\n"
        f"  enable: true\n"
        f"  parse-pure-ip: true\n"
        f"  override-destination: true\n"
        f"  sniff:\n"
        f"    HTTP:\n"
        f"      ports: [80, 8080-8880]\n"
        f"      override-destination: true\n"
        f"    TLS:\n"
        f"      ports: [443, 8443]\n"
        f"  skip-domain:\n"
        f"    - \"Mijia Cloud\"\n"
        f"    - \"+.push.apple.com\"\n\n"
    )
    body = "\n".join(out_lines).lstrip()
    if _adguard_local_available():
        body = patch_dns_for_adguard(body)
    return header + body


def get_status(base_dir: str, nas_proxy: str = "") -> dict:
    meta = load_meta(base_dir)
    installed = os.path.isfile(MIHOMO_BIN) and os.access(MIHOMO_BIN, os.X_OK)
    has_config = os.path.isfile(MIHOMO_CFG)
    mixed_port = int(meta.get("mixed_port") or 7890)
    lan_ip = _get_lan_ip()
    local_url = f"http://127.0.0.1:{mixed_port}"
    nas_using_builtin = (nas_proxy or "").strip().rstrip("/") == local_url

    res = {
        "installed": installed,
        "has_config": has_config,
        "running": False,
        "version": "",
        "mode": meta.get("mode", "rule"),
        "mixed_port": mixed_port,
        "lan_addr": f"{lan_ip}:{mixed_port}",
        "local_url": local_url,
        "nas_proxy": nas_proxy or "",
        "nas_using_builtin": nas_using_builtin,
        "sub_name": meta.get("sub_name", "默认订阅"),
        "sub_host": _mask_url(meta.get("sub_url", "")),
        "has_sub": bool(meta.get("sub_url")),
        "updated_at": int(meta.get("updated_at") or 0),
        "node_count": 0,
        "active_group": "",
        "active_node": "",
        "groups": [],
    }

    if not installed:
        return res

    try:
        ver = _mihomo_req(meta, "GET", "/version", timeout=2.0)
        res["running"] = True
        res["version"] = str(ver.get("version") or "")
    except Exception:
        return res

    try:
        cfg = _mihomo_req(meta, "GET", "/configs", timeout=2.5)
        if cfg.get("mode"):
            res["mode"] = str(cfg["mode"]).lower()
        if cfg.get("mixed-port"):
            res["mixed_port"] = int(cfg["mixed-port"])
            res["lan_addr"] = f"{lan_ip}:{res['mixed_port']}"
            res["local_url"] = f"http://127.0.0.1:{res['mixed_port']}"
    except Exception:
        pass

    try:
        pdata = _mihomo_req(meta, "GET", "/proxies", timeout=3.5)
        all_p = pdata.get("proxies") or {}
        groups = []
        leaf_types = {"Shadowsocks", "ShadowsocksR", "VMess", "VLESS", "Trojan", "Hysteria", "Hysteria2", "TUIC", "WireGuard", "Socks5", "Http", "Snell", "AnyTLS"}
        leaf_count = 0
        for name, info in all_p.items():
            t = info.get("type") or ""
            if t in leaf_types:
                leaf_count += 1
            if t == "Selector":
                nodes = []
                for n in (info.get("all") or []):
                    ni = all_p.get(n) or {}
                    hist = ni.get("history") or []
                    delay = int(hist[-1].get("delay") or 0) if hist else 0
                    nodes.append({
                        "name": n,
                        "type": ni.get("type") or "",
                        "delay": delay,
                    })
                groups.append({
                    "name": name,
                    "type": t,
                    "now": info.get("now") or "",
                    "nodes": nodes,
                })
        groups.sort(key=_group_sort_key)
        res["groups"] = groups
        res["node_count"] = leaf_count
        if groups:
            # Prefer first non-GLOBAL selector in rule mode, GLOBAL in global mode
            primary = groups[0]
            if res["mode"] == "global":
                for g in groups:
                    if g["name"] == "GLOBAL":
                        primary = g
                        break
            res["active_group"] = primary["name"]
            res["active_node"] = primary["now"]
    except Exception:
        pass

    return res


def control_service(base_dir: str, action: str, nas_proxy: str = "") -> dict:
    if action not in ("start", "stop", "restart"):
        raise ValueError(f"不支持的操作: {action}")
    if os.path.isfile(NAS_SH):
        subprocess.run(["bash", NAS_SH, "svc", "mihomo", action], timeout=12, check=False)
    else:
        if action in ("stop", "restart"):
            subprocess.run(["pkill", "-x", "mihomo"], check=False)
            time.sleep(0.5)
        if action in ("start", "restart") and os.path.isfile(MIHOMO_BIN):
            log_f = open(os.path.join(HOME_DIR, "mihomo.log"), "a", encoding="utf-8")
            subprocess.Popen([MIHOMO_BIN, "-d", MIHOMO_DIR], stdout=log_f, stderr=log_f, start_new_session=True)

    meta = load_meta(base_dir)
    if action in ("start", "restart"):
        for _ in range(12):
            try:
                _mihomo_req(meta, "GET", "/version", timeout=0.8)
                break
            except Exception:
                time.sleep(0.3)
    else:
        time.sleep(0.4)
    return get_status(base_dir, nas_proxy=nas_proxy)


def set_mode(base_dir: str, mode: str) -> dict:
    m = (mode or "").strip().lower()
    if m not in ("rule", "global", "direct"):
        raise ValueError("模式必须是 rule / global / direct")
    meta = load_meta(base_dir)
    _mihomo_req(meta, "PATCH", "/configs", {"mode": m}, timeout=4.0)
    meta["mode"] = m
    save_meta(base_dir, meta)
    return {"ok": True, "mode": m}


def select_node(base_dir: str, group: str, node: str) -> dict:
    if not group or not node:
        raise ValueError("缺少分组或节点名称")
    meta = load_meta(base_dir)
    q = urllib.parse.quote(group, safe="")
    _mihomo_req(meta, "PUT", f"/proxies/{q}", {"name": node}, timeout=4.0)
    return {"ok": True, "group": group, "node": node}


def test_group_delay(base_dir: str, group: str, test_url: str = "http://www.gstatic.com/generate_204", timeout_ms: int = 4500) -> dict:
    if not group:
        raise ValueError("缺少代理分组名称")
    meta = load_meta(base_dir)
    q = urllib.parse.quote(group, safe="")
    u = urllib.parse.quote(test_url, safe="")
    delays = _mihomo_req(meta, "GET", f"/group/{q}/delay?timeout={int(timeout_ms)}&url={u}", timeout=max(6.0, timeout_ms / 1000.0 + 3.0))
    return {"ok": True, "group": group, "delays": delays if isinstance(delays, dict) else {}}


def update_subscription(base_dir: str, url: str = "", name: str = "", nas_proxy: str = "") -> dict:
    meta = load_meta(base_dir)
    target_url = (url or "").strip() or (meta.get("sub_url") or "").strip()
    if not target_url.startswith(("http://", "https://")):
        raise ValueError("请输入有效的 http:// 或 https:// Clash 订阅链接")

    headers = {"User-Agent": "clash-verge/v2.2.3"}
    raw_bytes = None
    last_err = None
    # Try direct first, then fallback through local mihomo if already running
    openers = [
        urllib.request.build_opener(urllib.request.ProxyHandler({})),
        urllib.request.build_opener(urllib.request.ProxyHandler({
            "http": f"http://127.0.0.1:{int(meta.get('mixed_port') or 7890)}",
            "https": f"http://127.0.0.1:{int(meta.get('mixed_port') or 7890)}",
        })),
    ]
    for op in openers:
        try:
            req = urllib.request.Request(target_url, headers=headers)
            with op.open(req, timeout=18) as resp:
                raw_bytes = resp.read()
                if raw_bytes:
                    break
        except Exception as e:
            last_err = e

    if not raw_bytes:
        raise RuntimeError(f"下载订阅失败: {last_err}")

    raw_text = raw_bytes.decode("utf-8", "ignore")
    if "proxies:" not in raw_text and "proxy-providers:" not in raw_text and "proxy-groups:" not in raw_text:
        raise ValueError("订阅内容不是有效的 Clash/Mihomo YAML 格式（请确认使用 Clash 订阅链接）")

    os.makedirs(MIHOMO_DIR, exist_ok=True)
    merged = build_mihomo_config(
        raw_text,
        secret=meta["secret"],
        mixed_port=int(meta.get("mixed_port") or 7890),
        mode=meta.get("mode", "rule"),
    )
    tmp_cfg = MIHOMO_CFG + ".new"
    with open(tmp_cfg, "w", encoding="utf-8") as f:
        f.write(merged)
    os.chmod(tmp_cfg, 0o600)

    # Pre-flight validate config with mihomo -t so broken subscriptions never break the running proxy
    if os.path.isfile(MIHOMO_BIN):
        chk = subprocess.run([MIHOMO_BIN, "-d", MIHOMO_DIR, "-f", tmp_cfg, "-t"], capture_output=True, text=True, timeout=12)
        if chk.returncode != 0:
            try:
                os.remove(tmp_cfg)
            except OSError:
                pass
            err_tail = (chk.stdout + "\n" + chk.stderr).strip().splitlines()[-3:]
            raise RuntimeError("配置校验失败: " + " | ".join(err_tail))

    os.replace(tmp_cfg, MIHOMO_CFG)
    meta["sub_url"] = target_url
    if name and name.strip():
        meta["sub_name"] = name.strip()
    elif not meta.get("sub_name"):
        meta["sub_name"] = "Clash 订阅"
    meta["updated_at"] = int(time.time())
    save_meta(base_dir, meta)

    # Hot reload running mihomo or start it
    reloaded = False
    try:
        _mihomo_req(meta, "PUT", "/configs?force=true", {"path": MIHOMO_CFG}, timeout=6.0)
        reloaded = True
    except Exception:
        pass
    if not reloaded:
        control_service(base_dir, "start", nas_proxy=nas_proxy)

    return get_status(base_dir, nas_proxy=nas_proxy)
