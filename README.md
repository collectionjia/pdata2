# Polymarket Market Making Bot

Rust 做市 bot 骨架，面向 **deposit wallet (POLY_1271) + 低延迟 + 双边报价**，附带 **Web 监控面板**。

## 结构

```
pdata2/
├── mm-bot/          # Rust 做市主程序（7×24 热路径 + API/WS）
├── dashboard/       # React 监控面板
├── setup/           # TypeScript 一次性 wallet 部署 / approve
└── .env.example     # 环境变量模板
```

## 快速开始

### 1. 部署 deposit wallet（一次性）

```bash
cd setup
cp ../.env.example ../.env   # 填入 PRIVATE_KEY, BUILDER_* 等
npm install
npm run deploy-wallet
npm run approve              # 需设置 PUSD_ADDRESS, EXCHANGE_ADDRESS
```

### 2. 获取 API Key

从 [polymarket.com/settings](https://polymarket.com/settings) 手动创建 API credentials（deposit wallet 生产环境推荐）。

### 3. 配置 mm-bot

```bash
cp .env.example .env
# 填入:
#   POLYMARKET_PRIVATE_KEY
#   DEPOSIT_WALLET_ADDRESS
#   POLYMARKET_API_KEY / SECRET / PASSPHRASE
#   TOKEN_ID          # 目标 market 的 outcome token
#   SPREAD, ORDER_SIZE
#   DASHBOARD_PORT=8787
```

### 4. 一键启动（推荐）

```bash
cp .env.example .env   # 首次配置
chmod +x start.sh scripts/start.sh kronos-service/setup.sh

./start.sh             # 同时启动 bot + kronos + dashboard
# 或: ./scripts/start.sh
```

打开 http://127.0.0.1:5173 ，`Ctrl+C` 停止全部服务。

单独启动 / 查看日志：

```bash
./start.sh bot
./start.sh kronos
./start.sh dashboard
./start.sh logs bot      # tail -f .run/logs/bot.log
```

### 4b. 分开启动（可选）

```bash
# 终端 1 — bot（内置 API :8787）
cd mm-bot && source ../.env && cargo run

# 终端 2 — Kronos 预测 :8788
cd kronos-service && ./setup.sh && source .venv/bin/activate && uvicorn app:app --port 8788

# 终端 3 — 面板 dev server（:5173，自动代理到 bot）
cd dashboard && npm install && npm run dev
```

**生产模式（单进程托管面板）：**

```bash
cd dashboard && npm install && npm run build
cd ../mm-bot && cargo run --release
```

打开 http://localhost:8787（bot 会托管 `dashboard/dist` 静态文件）

## 监控面板

实时展示：

- Bot 状态、WS 连接
- Fair / Bid / Ask 报价
- Inventory、成交数、requote 次数
- Orderbook 深度（Top 8）
- 事件日志（fill / order / requote）
- **Kronos 预测**：基于 [shiyu-coder/Kronos](https://github.com/shiyu-coder/Kronos) 预测 5 分钟窗口结束 BTC 价格

API：

| 端点 | 说明 |
|------|------|
| `GET /api/state` | 当前快照 JSON |
| `POST /api/predict` | Kronos 窗口结束价预测（代理到 Python 服务） |
| `WS /ws` | 实时推送状态 |

### Kronos 预测服务

`./start.sh` 会自动启动 Kronos（首次运行会自动执行 `kronos-service/setup.sh` 安装依赖）。

若不需要预测，在 `.env` 中设置 `KRONOS_ENABLED=0`。

**pip 报错 `Missing dependencies for SOCKS support`：**  
说明终端里设置了 `HTTP_PROXY=socks5://...`，pip 需要 PySocks 才能走 SOCKS 代理。`setup.sh` 已在安装依赖时临时取消代理；若仍失败，可手动执行：

```bash
cd kronos-service
env -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY ./setup.sh
```

或在当前终端临时关闭代理后再安装：`unset HTTP_PROXY HTTPS_PROXY ALL_PROXY`

## 架构

```
WS orderbook ──→ strategy (mid-price + spread) ──→ cancel + 双边 GTC
WS user events ──→ inventory 跟踪
CLOB client ──→ heartbeat 自动保活（断连撤单）
Monitor ──→ HTTP/WS :8787 ──→ Dashboard
```

## 生产部署

```ini
# /etc/systemd/system/polymarket-mm.service
[Unit]
Description=Polymarket MM Bot
After=network.target

[Service]
Type=simple
User=trader
WorkingDirectory=/path/to/pdata2/mm-bot
EnvironmentFile=/path/to/pdata2/.env
ExecStart=/path/to/pdata2/mm-bot/target/release/polymarket-mm-bot
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

部署前先 `cd dashboard && npm run build`，bot 会自动托管静态文件。

## 注意事项

- pUSD 必须在 **deposit wallet** 地址，EOA 余额不算
- 新账户建议先在 Web UI 手动下一笔，初始化账户状态
- API Key 优先从 Web UI 获取，避免 L1 认证绑错地址
- 面板是**只读监控**，不下单、不改策略
