# NovaNAS

> **把闲置安卓手机（Termux ARM64）改造成 24/7 轻量全栈个人云 OS** — 同样原生适配 Linux 服务器、VPS 与 Docker。

[![Python Stdlib](https://img.shields.io/badge/Backend-Python%20Stdlib%20Zero--Deps-d4b483?style=flat-square&logo=python&logoColor=white)](docs/ARCHITECTURE.md)
[![Frontend Build](https://img.shields.io/badge/Frontend-Zero--Dep%20Node%20Bundler%20%2B%20PWA-1f2430?style=flat-square&logo=javascript&logoColor=d4b483)](frontend/README.md)
[![Routes](https://img.shields.io/badge/API%20Routes-Declarative-2b303b?style=flat-square)](docs/ARCHITECTURE.md)
[![Platform](https://img.shields.io/badge/Platform-Termux%20ARM64%20%7C%20Linux%20%7C%20Docker-3b4252?style=flat-square)](#快速开始与开发指南)

**NovaNAS** 是一套专为低功耗自托管设备打造的个人私有云 Web 操作系统。它采用统一的 **Obsidian Smoked Glass（黑曜石冷烟毛玻璃）+ Warm Champagne（`#d4b483` 香槟金）/ Pearl White** 高定暗黑视觉体系，后端完全基于 **Python 标准库零三方依赖微内核**，前端采用 **PC 端零依赖模块化构建 + 按需懒加载 Chunk + 轻量 PWA 应用壳**，在旧手机 ARM64 环境下也能实现毫秒级响应与全天候低功耗稳定运行。

- 详细系统设计与接口契约：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- 前端模块化构建说明：[frontend/README.md](frontend/README.md)
- PC 伴随服务与远程桌面桥接：[pc-agent/README.md](pc-agent/README.md)
- 历史版本与演进记录：[CHANGELOG.md](CHANGELOG.md)

---

## 核心亮点与实测性能

### 1. 真·前后端分离与零依赖微内核

- **纯标准库分层后端（`backend/`）**：拆分为 `core/`（配置、认证、路由、HTTP 传输层、EventBus、SQLite WAL + FTS5 引擎、系统遥测）、`routers/`（**20 个域路由模块**）与 `services/`（领域服务层），**零第三方 `pip` 依赖**，开箱即跑，极低内存占用。
- **模块化零依赖前端（`frontend/`）**：`frontend/src/` 下的模块化源文件（HTML Partials、分层 CSS、模块化 JS、独立 `/m/<token>` 分享模板、PWA Shell），由零依赖 Node.js 构建器 `frontend/build.mjs` 在 PC 侧完成校验与构建；手机端仅需通过 Python 直接托管 `static/`，**无需在手机安装 Node 工具链**。
- **按需懒加载与零 CPU 预压缩传输**：低频重型模块拆分为 **11 个按需懒加载页面 Chunk**（`static/chunks/*.js`），构建期预生成 Level-9 `.gz` 静态副本，配合弱 `ETag / 304 Not Modified`、`?v=<hash>` `immutable` 长效缓存与动态 JSON Gzip，大幅压缩移动端公网首屏流量且手机端零实时压缩 CPU 开销：

| 核心静态资源 | 原始体积 | Level-9 `.gz` 传输体积 | 体积缩减 | 缓存策略 |
| :--- | :---: | :---: | :---: | :--- |
| `static/app.js`（核心 SPA 运行时） | 526 KiB | **128 KiB** | **-76%** | `?v=<hash>` `immutable` + 弱 `ETag` |
| `static/style.css`（黑曜石视觉系统） | 462 KiB | **76 KiB** | **-84%** | `?v=<hash>` `immutable` + 弱 `ETag` |
| `static/index.html`（SPA 入口壳） | 411 KiB | **79 KiB** | **-81%** | `no-cache` + 弱 `ETag` |
| `static/chunks/*.js`（11 个懒加载页） | 按需加载 | Level-9 `.gz` | 按需触发 | 路由切换时去重懒加载 |

---

### 2. 核心应用矩阵

| 应用域 | 核心能力 |
| :--- | :--- |
| **文件与相册** | 大文件（`> 8 MB`）4 步分片断点续传 + SHA-256 校验与速率进度条；纯 Python 标准库 JPEG EXIF 解析时间线（`/api/media/timeline`）；低功耗限速后台缩略图预热队列（`/api/media/thumbs/warm`）；HTTP `Range 206` 视频流与在线预览 |
| **备忘录 Pro & 自由白板** | 腾讯文档风格连续自由光标富文本编辑（`contenteditable` 无损 Markdown 双向序列化）、KaTeX 数学公式、围栏代码块、复选框、SSE 多端实时协作、历史版本快照预览与一键回滚（`/api/memos/history`）；支持亮/暗双主题与自定义阅读宽度的公开外链分享 `/m/<token>` |
| **全局 `Ctrl+K` 命令面板** | 基于 SQLite WAL + FTS5 全文检索（自动降级 `LIKE`），`Ctrl+K` / `Cmd+K` 一键跨备忘录、文件、账单与内置应用毫秒直达 |
| **远程桌面与 PC 伴随控制** | 独立 `pc-agent/` 子工程：Linux/Fedora 实时遥测、电源/音量/剪贴板远程控制、WOL 局域网唤醒；基于 `guacd:1.6.0`（EGFX）与服务端 WebP 动态降采样 RDP 桥接（`high` / `smooth` / `lite` 三档画质），深度适配移动端固定触控板、快捷组合键条与中文 IME |
| **内置代理中心与全屋去广告** | Mihomo 代理内核生命周期管理、模式切换、节点分组并发测速与订阅更新；AdGuard Home 去广告联动；一键系统与网络健康自检弹窗（`/api/diagnostics/health`） |
| **复古游戏厅** | 手机浏览器运行模拟器，NAS 提供游戏、核心和云存档。点「续玩」恢复最新进度，点「⋯」选择槽位、调整核心或从头开始。 |
| **电子书与摄像头** | 电子书书架、PDF 阅读与朗读；支持在兼容安卓设备上使用摄像头、音频与事件记录。 |
| **影音娱乐与生活工具** | 私人音乐站（网易云扫码/歌单 + 本地曲库）、IPTV 直播 / 影视 / DLNA 投屏、本地 CBZ 与在线漫站阅读器、图片工坊、健身记录、账单统计、PBKDF2 + AES-256-GCM 密码库 & 2FA（TOTP）、内置多模型 AI 助手与定时自动化任务 |

---

### 3. 游戏厅使用说明

将自己的游戏放在 `<NAS_ROOT>/Games/` 下，或在游戏厅上传。ZIP 等多平台格式请按平台放入 `GBA/`、`NDS/` 等目录。默认从 NAS 加载，首次使用缺失的核心需要联网下载。`backend/game_assets.json` 记录常用资源的 SHA-256，实际资源缓存在 `Games/.ejs_cache/`，不随仓库分发。

切换核心时请留意存档是否兼容。自动存档先尝试写入浏览器，再同步到 NAS；若同步失败，请在原浏览器的游戏菜单中重试或导出。日常备份不包含 ROM，请单独备份游戏文件。

### 4. 运维与可靠性保障

- **每日自动数据备份**：内置后台定时任务与 `/api/ops/backups/run` 接口，将业务 JSON 数据与 `sqlite3.Connection.backup()` 在线一致性快照原子打包为 `novanas-backup-*.tar.gz` 存入 `<NAS_ROOT>/Backups/`，自动保留最近 **14 份** 并严格剔除敏感密钥与凭据文件。
- **一键自愈与自检（`/api/ops/self-heal`）**：自动执行 SQLite WAL Checkpoint 与完整性校验、清理超过 6 小时的残余分片上传临时目录、探测本地 DNS 连通性并校验备份新鲜度；同时提供动态生成的接口目录 `/api/docs?format=html`。
- **低功耗统一 SSE 监控总线（`/api/system/stream`）**：基于线程安全 `EventBus` 实现按需订阅——仅在有活跃客户端连接时每 3 秒采集推送 CPU / 内存 / 磁盘 / 电池 / 网速遥测，无订阅时自动休眠，零后台唤醒。
- **轻量 PWA 应用壳**：支持桌面与手机端添加到主屏幕以独立窗口运行；`sw.js` 严格仅缓存 `?v=` 不可变静态资源，自动绕过 `/api/*`、`/m/*`、SSE 流与视频 `Range` 请求。
- **事务型安全部署与端到端测试**：`safe_deploy.sh` 自动完成 Python 语法/导入检查、JS 校验、快照记录、脱离会话重启、HTTP 200 健康探测与失败自动回滚；配套零依赖端到端测试套件 `tests/test_refactor_suite.py`（沙箱隔离，不污染真实数据）。

---

## 系统架构

```mermaid
flowchart TD
    WAN["外部公网访问 (HTTPS 穿透 / 中继转发)"]
    LAN["局域网设备 (PC / 手机 / 平板 / TV)"]

    subgraph NAS["Phone NAS / Linux Host (Python Stdlib :8888)"]
        HTTP["HTTP & 传输加速层 (Pre-Gzip / ETag 304 / Immutable / Range 206)"]
        AUTH["认证与安全守卫 (HMAC Session / WAN Guard / Share Token)"]
        ROUTER["声明式路由中心 (20 个域模块)"]
        BUS["统一 EventBus SSE (/api/system/stream / /api/memos/stream)"]
        DB["SQLite WAL + FTS5 (全文检索 & 备忘录版本历史)"]
        OPS["运维服务层 (每日自动备份 / 自愈巡检 / EXIF 缩略图预热)"]
        STATIC["静态资产托管 (static/ 核心包 + 9 懒加载 Chunk + PWA)"]
        AUX["伴随生态服务 (Mihomo / OpenList / qBittorrent / MiniDLNA / NCM API)"]
    end

    subgraph PC["Desktop Workstation (可选伴随栈 pc-agent/)"]
        AGENT["pc_agent.py (:9876 遥测 / 电源 / 剪贴板 / 音量)"]
        RDP["pc_rdp_bridge.js + rdp_scaler.py (:9877 WebP 降采样桥接)"]
        GUACD["guacd 1.6.0 (:4822 EGFX RDP 引擎)"]
        BUILD["frontend/build.mjs (零依赖构建 -> static/)"]
    end

    WAN --> HTTP
    LAN --> HTTP
    HTTP --> STATIC
    HTTP --> AUTH
    AUTH --> ROUTER
    ROUTER --> BUS
    ROUTER --> DB
    ROUTER --> OPS
    ROUTER --> AUX
    ROUTER -->|"局域网 API / WOL"| AGENT
    WAN -.->|"直连隧道低延迟帧流"| RDP
    LAN -.->|"WebSocket RDP"| RDP
    RDP --> GUACD
    BUILD -.->|"同步构建产物"| STATIC
```

---

## 仓库目录结构

```text
novanas/
├── server.py                  # 轻量兼容入口脚本（启动 :8888 门户服务）
├── safe_deploy.sh             # 安全部署转发入口 -> deploy/safe_deploy.sh
├── backend/                   # 纯 Python 标准库模块化后端（零第三方 pip 依赖）
│   ├── app.py                 # 路由装配、静态资源托管、中间件与每日备份调度启动
│   ├── core/                  # config / auth / router / http / event_bus / db / telemetry / storage
│   ├── routers/               # 20 个域路由模块（auth, system, ops, search, files, media, memos_life, pc_proxy 等）
│   └── services/              # 领域服务层（backup_service, media_service 等）
├── frontend/                  # PC 侧零依赖模块化前端源码与构建器
│   ├── build.mjs              # 语法校验、HTML/CSS/JS 组装、懒加载分包、PWA、Share 模板与 Level-9 .gz
│   └── src/                   # html/ partials、styles/ 分层样式、js/ 模块、share/ 外链页、pwa/
├── static/                    # 生产静态资源（由 build.mjs 生成，附带 .gz 预压缩副本）
│   ├── index.html (.gz)       # SPA 入口壳
│   ├── style.css (.gz)        # Obsidian Smoked Glass 主题样式
│   ├── app.js (.gz)           # 精简核心运行时
│   ├── chunks/*.js (.gz)      # 11 个按需懒加载页面 Chunk
│   ├── share/memo-share.html  # 编译后的公开备忘录分享模板（/m/<token>）
│   ├── manifest.webmanifest   # PWA 清单与 sw.js
│   └── pc-desktop.html (.gz)  # 自托管 HTML5 远程桌面客户端
├── pc-agent/                  # 桌面伴随服务源码（pc_agent.py / pc_rdp_bridge.js / rdp_scaler.py）
├── deploy/                    # 部署与同步脚本（safe_deploy.sh / sync_to_nas.sh）
├── docs/                      # 架构文档（ARCHITECTURE.md）
├── tests/                     # 纯标准库端到端集成与回归测试套件（test_refactor_suite.py）
├── install.sh / nas.sh        # Termux / Linux 一键安装与多服务守护脚本
└── Dockerfile / docker-compose.yml
```

---

## 快速开始与开发指南

### 1. 本地开发与前端构建（PC 侧）

修改 `frontend/src/` 下任意 HTML / CSS / JS 后，无需 `npm install`，直接使用 Node.js（推荐 v20+）构建并校验：

```bash
# 构建 static/ 核心产物、11 个懒加载 Chunk、PWA 文件、分享模板与 Level-9 .gz
node frontend/build.mjs

# 仅校验模块语法、manifest 一致性与 static/ 产物零漂移
node frontend/build.mjs --check
```

本地快速启动预览（使用独立临时数据目录，不污染业务数据）：

```bash
NOVANAS_PORT=8888 NOVANAS_ROOT=./tmp_nas NOVANAS_DATA_DIR=./tmp_data python3 server.py
```

访问 `http://127.0.0.1:8888` 即可进入门户。

### 2. 手机 Termux 启动与部署

在旧安卓手机安装 **Termux** 与 **Termux:API**（推荐 F-Droid 版本，并在系统设置中放行后台保活与休眠不断网）：

```bash
pkg update && pkg install -y git python
git clone https://github.com/alatzr/novaNas.git ~/novanas
cd ~/novanas

# 方式 A：直接启动核心门户服务（端口 8888）
python3 server.py

# 方式 B：一键初始化完整 Termux 伴随环境并使用守护脚本管理
chmod +x install.sh nas.sh
./install.sh
~/nas.sh status
```

> **Linux 服务器 / Docker 快速体验**：也可直接使用 `docker compose up -d` 启动，或在任意 Linux 主机通过 `NOVANAS_ROOT=/data/nas ./install.sh` 原生部署。

### 3. 运行自动化测试

零第三方测试框架依赖，使用临时沙箱端口与隔离目录检查后端关键路由、Gzip/ETag/304、认证与 WAN 守卫、SSE、分片上传、FTS5 检索、备忘录历史、自动备份、自愈巡检与 EXIF 时间线：

```bash
# 运行完整端到端测试套件
python3 tests/test_refactor_suite.py

# 可选：安装 Playwright 与 Chrome 或 Chromium 后，验证游戏管理弹窗和分页
python3 tests/games_dialog_browser.py

# 运行部署前静态语法、导入与构建完整性检查
bash safe_deploy.sh --check-only
```

### 4. 安全同步与零停机部署

```bash
# 从 PC 构建、预检并同步至局域网手机 NAS，自动触发远端安全重启与健康回滚
bash deploy/sync_to_nas.sh --host 192.168.1.x --port 8022 --msg "feat: update novanas"

# 仅在目标主机执行事务型安全部署（语法检查 -> 快照 -> 脱离会话重启 -> HTTP 200 校验）
bash safe_deploy.sh --msg "deploy update"
```

---

## 环境变量与隐私安全说明

### 常用环境变量

| 环境变量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `NOVANAS_ROOT` | `/sdcard/NAS`（Termux）或 `~/NovaNAS_Data` | NAS 存储根目录（文件、相册、自动备份目录 `Backups/` 等） |
| `NOVANAS_DATA_DIR` | 项目根目录 | 运行期配置、业务 JSON 与 `novanas_core.db` 存放路径 |
| `NOVANAS_HOST` | `0.0.0.0` | HTTP 服务监听地址 |
| `NOVANAS_PORT` | `8888` | HTTP 服务监听端口 |
| `NOVANAS_INIT_PASS` | `novanas123` | 首次初始化门户密码（首次登录后请立即在设置中修改） |

### 隐私与密钥隔离策略

- **严格的 `.gitignore` 隔离**：所有运行期凭据、个人配置与业务数据库均被 `.gitignore` 排除，绝不进入公开仓库：
  - 认证与网络：`config.json`、`pc_agent_config.json`、`mihomo_meta.json`、`pica_config.json`、`cf_tunnel_token`、各类 `*_cookie*.txt`
  - 个人数据：`novanas_core.db*`、`memos_data.json`、`bills_data.json`、`vault_data.json`、`ai_config.json`、`ai_history.json`、`fitness_data.json`、`known_devices.json`、`wol_devices.json`、`agent_workspace/`
- **最小权限原则**：运行期配置文件建议保持 `chmod 600`；所有公网穿透（如自定义域名 `https://nas.example.com` 或私有中继）均采用**纯出站隧道**，无需在家庭路由器暴露任何入站端口，后端自动校验 `CF-Connecting-IP` / `X-Real-IP` 拦截未登录公网请求。
- **换机无损迁移**：日常可直接在面板或通过 `/api/ops/backups/run` 导出加密/离线归档，换机时仅需恢复业务数据归档与少量本地凭据配置即可完整重建。
