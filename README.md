# NovaNAS — 轻量全能个人云 OS（旧手机 Termux / Linux 云服务器通用）

**NovaNAS** 是一套零重量级依赖（原生 Python + 极简前端 + 本地 Node 网易云服务）的个人私有云操作系统。最初运行在华为 nova 2s（Termux），现已全面适配 **任意旧安卓手机** 与 **任意 Linux 云服务器 / VPS / Docker**。

采用统一的 **黑曜石冷烟毛玻璃（Obsidian Smoked Glass）+ 香槟金 / 珍珠白** 极简视觉语言，桌面端配备 Arc / macOS 悬浮可折叠侧栏与 `Ctrl + K` Spotlight 全局秒搜，手机端配备 iOS 悬浮液态毛玻璃底栏与全屏沉浸式音乐播放页。

---

项目更新和影视中心的验证记录见 [开发进度归档](CHANGELOG.md)。

## 核心功能全景

| 模块 | 核心能力 |
| :--- | :--- |
| **系统概览** | 实时 CPU / 内存 / 存储 / 电池温度 / 网速仪表盘；点击「NAS 存储」弹出毛玻璃分类统计；常用应用自定义置顶、分类筛选、`Ctrl+K` 秒搜；跨端共享剪贴板与临时快传（24h 自动释放） |
| **文件管理** | 网格/列表切换、在线文本编辑、批量上传/移动/复制/删除、在线预览 |
| **相册与影音** | 照片墙（自动生成缩略图缓存）、电影流式播放（HTTP Range 206）、DLNA 客厅电视直连 |
| **私人音乐站** | 集成 `@neteasecloudmusicapienhanced/api`，支持网易云 App 扫码登录、黑胶 VIP 极高音质直连 CDN 秒切 + 下一首预加载、一键红心同步「我喜欢的音乐」、同步滚动歌词（点歌词跳播）、一键下载无损+歌词到 `/Music`，本地音乐与网易云歌单统一呈现在横向封面墙 |
| **AI 助手** | 多模型 / 多套 API 配置、长期记忆 (`MEMORY.md`)、Markdown 技能插件、定时自动化任务 (Cron)、工具调用（巡检 NAS / 查天气 / 搜文件 / 推磁力 / **自动记账**），所有设置收纳进统一「⚙ AI 设置」弹窗，历史会话黑曜石浮窗管理 |
| **账单统计** | 直接把账单/大白话发给 AI 助手自动分类入账，支持月度收支结余、预算进度条、分类占比、手动记账与导出 CSV |
| **全网下载** | 原生抖音无水印 1080p 解析 + `yt-dlp`（自动代理 + Node EJS 解密 + Cookies 支持）下载 B站 / X(Twitter) / YouTube 高清 MP4 或提取 MP3 |
| **全网热榜** | 9 大实时热点聚合（🎮 游戏资讯：游研社+机核、🤖 科技 AI：IT之家+36氪+少数派、B站、微博、抖音、百度、头条、GitHub、Hacker News） |
| **网络与隐私** | 局域网 254 IP 并发蹭网检测（支持备注信任设备）、内网/公网延迟与上下行测速仪、**PBKDF2 + AES-256-GCM 私有密码箱 & 2FA 动态验证码 (TOTP)** |
| **漫画 / IPTV / 云游戏** | 本地 CBZ + 在线漫画源阅读器、央视/卫视 IPTV 直播、网页版复古云游戏厅（GBA/NES/SFC/NDS/PS1/PSP） |
| **个性化与设置** | iOS 分组设置页、桌面壁纸管理（刷新随机 / 固定壁纸 / 纯净暗黑 / 从 NAS 相册选 / 自定义上传 + 横竖屏自动双层流光无裁切适配）、内外网动态 IP 一键切换 |

---

## 容灾与快速重建指南（手机坏了也不怕）

### 方案 A：换另一台旧安卓手机（Termux 一键重建）

1. 在新旧手机上安装 **Termux** 和 **Termux:API**（推荐从 F-Droid 下载）。
2. 在手机设置中将 Termux 与 Termux:API 的「电池优化 / 应用启动管理」设为**手动管理（允许自启动、关联启动、后台活动）**，并在电池设置中开启「休眠时始终保持网络连接」。
3. 打开 Termux 执行：
```bash
pkg update && pkg install -y git
git clone git@github.com:alatzr/novaNas.git ~/novanas
# 或 HTTPS：git clone https://github.com/alatzr/novaNas.git ~/novanas
cd ~/novanas
chmod +x install.sh nas.sh
./install.sh
```
4. （可选）配置 Cloudflare Tunnel 公网穿透：将你的 Tunnel Token 写入 `~/novanas/cf_tunnel_token`，运行 `~/nas.sh start` 即可通过自定义域名公网访问。

---

### 方案 B：部署到 Linux 云服务器 / VPS

#### 方式 1：Docker 一键启动（最推荐，60 秒跑起来）
```bash
git clone https://github.com/alatzr/novaNas.git
cd novaNas
docker compose up -d
```
打开 `http://<服务器IP>:8888` 即可进入（默认初始密码 `novanas`，首次登录后请立刻在「设置 → 修改门户访问密码」更改）。

#### 方式 2：Linux 原生部署（Ubuntu / Debian / CentOS）
```bash
git clone https://github.com/alatzr/novaNas.git ~/novanas
cd ~/novanas
chmod +x install.sh
NOVANAS_ROOT=/data/nas ./install.sh
```
如需开机自启，可配置 `systemd` 服务指向 `python3 ~/novanas/server.py` 与 `node ~/ncm-api/start.js`。

---

## 个人数据备份清单（换机无损迁移）

本仓库通过 `.gitignore` **严格排除了所有个人隐私与密钥文件**。如需换机时完整保留你的历史配置与数据，只需定期备份手机 `~/novanas/` 下的以下 JSON/TXT 文件（可打包加密存网盘或电脑）：

- `config.json`：门户登录密码哈希与外网域名配置
- `ai_config.json` / `ai_history.json` / `agent_workspace/`：AI API 密钥、模型配置、对话历史与长期记忆
- `bills_data.json`：账单统计全部收支记录
- `vault_data.json`：AES-256-GCM 加密密码箱数据
- `known_devices.json` / `wol_devices.json`：局域网信任设备与远程开机 MAC 列表
- `wallpaper_config.json` / `static/wallpapers/custom_*`：自定义壁纸配置
- `ncm_cookie.txt` / `ytdlp_cookies.txt` / `cf_tunnel_token`：登录态与公网穿透 Token（换机后重新扫码/填写也可秒恢复）

---

## 项目目录结构

```text
novanas/
├── server.py           # 核心 HTTP/Range/API 服务 (端口 8888)
├── agent_engine.py     # AI Agent 引擎（工具调用、记忆、技能、Cron）
├── fun_features.py     # 全网下载 (yt-dlp + 抖音无水印)、云游戏、WOL、本地音乐
├── life_tools.py       # 账单统计、9大热榜聚合、局域网扫描、AES-256-GCM 密码箱
├── ncm_client.py       # 网易云音乐 API 桥接（扫码登录、VIP 缓存、红心、下载）
├── venera_runner.mjs   # 在线漫画源运行器
├── nas.sh              # Termux 多服务守护与启停脚本
├── install.sh          # Termux / Linux VPS 通用一键部署脚本
├── Dockerfile          # Docker 镜像构建文件
├── docker-compose.yml  # Docker Compose 一键编排
└── static/             # 前端静态资源 (index.html / app.js / style.css / login-bg.webp / wallpapers/)
```
