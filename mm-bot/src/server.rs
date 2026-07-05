use std::net::SocketAddr;
use std::path::PathBuf;
use std::str::FromStr;
use std::sync::Arc;

use anyhow::Result;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::Json;
use axum::Router;
use futures::{SinkExt, StreamExt};
use polymarket_client_sdk_v2::types::{Decimal, U256};
use rust_decimal::RoundingStrategy;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};
use tokio::net::TcpListener;
use tokio::sync::RwLock;
use tower_http::cors::{Any, CorsLayer};
use tower_http::services::{ServeDir, ServeFile};
use tracing::info;

use crate::client::{derive_api_credentials, ClobSession, WalletCredentials};
use crate::monitor::MonitorHandle;
use crate::negrisk_scan::NegRiskScanHandle;
use crate::tp_sl;
use crate::wallet_store::{self, TpSlSettings};

#[derive(Clone)]
struct AppState {
    monitor: MonitorHandle,
    negrisk_scan: NegRiskScanHandle,
    wallet: Arc<RwLock<Option<ClobSession>>>,
}

pub async fn run_dashboard_server(
    port: u16,
    monitor: MonitorHandle,
    negrisk_scan: NegRiskScanHandle,
) -> Result<()> {
    monitor.init_prediction_history().await;
    let wallet = Arc::new(RwLock::new(None));
    if let Some(creds) = wallet_store::load_credentials() {
        match ClobSession::connect_wallet(&creds).await {
            Ok(session) => {
                *wallet.write().await = Some(session);
                info!("wallet restored from saved session");
                monitor.record_info("钱包已自动恢复连接").await;
            }
            Err(err) => {
                tracing::warn!(%err, "saved wallet reconnect failed");
            }
        }
    }

    let state = AppState {
        monitor: monitor.clone(),
        negrisk_scan,
        wallet: wallet.clone(),
    };

    tp_sl::spawn_tp_sl_monitor(wallet, monitor);

    let dashboard_dist = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("dashboard")
        .join("dist");

    let mut app = Router::new()
        .route("/api/state", get(get_state))
        .route("/api/predict", post(post_predict))
        .route("/api/predict/chainlink", post(post_predict_chainlink))
        .route("/api/predict/record", post(post_predict_record))
        .route("/api/predict/history/clear", post(post_predict_history_clear))
        .route("/api/wallet/status", get(get_wallet_status))
        .route("/api/wallet/account", get(get_wallet_account))
        .route("/api/wallet/derive-api", post(post_wallet_derive_api))
        .route("/api/wallet/test", post(post_wallet_test))
        .route("/api/wallet/disconnect", post(post_wallet_disconnect))
        .route("/api/wallet/trade", post(post_wallet_trade))
        .route("/api/wallet/sell", post(post_wallet_sell))
        .route("/api/wallet/tpsl", get(get_wallet_tpsl).post(post_wallet_tpsl))
        .route("/api/negrisk/scan", get(get_negrisk_scan))
        .route("/api/negrisk/scan/run", post(post_negrisk_scan_run))
        .route("/ws", get(ws_handler))
        .with_state(state)
        .layer(
            CorsLayer::new()
                .allow_origin(Any)
                .allow_methods(Any)
                .allow_headers(Any),
        );

    if dashboard_dist.join("index.html").exists() {
        info!(path = %dashboard_dist.display(), "serving dashboard static files");
        app = app.fallback_service(
            ServeDir::new(&dashboard_dist)
                .not_found_service(ServeFile::new(dashboard_dist.join("index.html"))),
        );
    }

    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    let listener = TcpListener::bind(addr).await?;
    info!(%addr, "dashboard server listening");

    axum::serve(listener, app).await?;
    Ok(())
}

async fn get_state(State(state): State<AppState>) -> impl IntoResponse {
    axum::Json(state.monitor.snapshot().await)
}

async fn get_negrisk_scan(State(state): State<AppState>) -> impl IntoResponse {
    axum::Json(state.negrisk_scan.snapshot().await)
}

async fn post_negrisk_scan_run(State(state): State<AppState>) -> impl IntoResponse {
    if state.negrisk_scan.snapshot().await.status == "scanning" {
        return (
            StatusCode::CONFLICT,
            Json(serde_json::json!({
                "ok": false,
                "error": "扫描正在进行中"
            })),
        )
            .into_response();
    }

    let handle = state.negrisk_scan.clone();
    tokio::spawn(async move {
        let client = match crate::net::direct_http_client() {
            Ok(c) => c,
            Err(err) => {
                tracing::warn!(%err, "negrisk scan client build failed");
                return;
            }
        };
        handle.run_scan(&client).await;
    });

    (
        StatusCode::ACCEPTED,
        Json(serde_json::json!({ "ok": true, "message": "扫描已启动" })),
    )
        .into_response()
}

#[derive(Serialize)]
struct WalletStatusResp {
    connected: bool,
    persistent: bool,
    deposit_wallet: Option<String>,
    signer_address: Option<String>,
    tpsl: TpSlSettings,
    open_positions: usize,
}

async fn get_wallet_status(State(state): State<AppState>) -> impl IntoResponse {
    let guard = state.wallet.read().await;
    let persistent = wallet_store::load().wallet.is_some();
    let tpsl = wallet_store::tpsl_settings();
    let open_positions = wallet_store::list_positions().len();
    match guard.as_ref() {
        Some(session) => {
            let deposit_wallet = format!("{}", session.deposit_wallet());
            let signer_address = session.signer_address().await.ok().map(|a| format!("{a}"));
            Json(WalletStatusResp {
                connected: true,
                persistent,
                deposit_wallet: Some(deposit_wallet),
                signer_address,
                tpsl,
                open_positions,
            })
        }
        None => Json(WalletStatusResp {
            connected: false,
            persistent,
            deposit_wallet: wallet_store::load().wallet.as_ref().map(|w| w.deposit_wallet.clone()),
            signer_address: None,
            tpsl,
            open_positions,
        }),
    }
}

#[derive(Serialize)]
struct WalletAccountResp {
    connected: bool,
    balance: Option<String>,
    orders: Vec<crate::client::WalletOrderView>,
    positions: Vec<crate::client::WalletPositionView>,
}

async fn get_wallet_account(State(state): State<AppState>) -> impl IntoResponse {
    let snap = state.monitor.snapshot().await;
    let guard = state.wallet.read().await;
    let Some(session) = guard.as_ref() else {
        return Json(WalletAccountResp {
            connected: false,
            balance: None,
            orders: vec![],
            positions: vec![],
        })
        .into_response();
    };

    let extra_tokens: Vec<(String, String)> = wallet_store::list_positions()
        .into_iter()
        .map(|p| (p.token_id, p.side))
        .collect();

    match session
        .fetch_account_snapshot(
            Some(snap.token_id.as_str()),
            snap.down_token_id.as_deref(),
            &extra_tokens,
        )
        .await
    {
        Ok(snapshot) => {
            let mut positions = snapshot.positions;
            let mut orders = snapshot.orders;
            enrich_orders(&mut orders, &snap);
            for pos in positions.iter_mut() {
                enrich_position(session, pos, &snap).await;
            }
            Json(WalletAccountResp {
                connected: true,
                balance: Some(snapshot.balance),
                orders,
                positions,
            })
            .into_response()
        }
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({
                "connected": true,
                "error": err.to_string(),
            })),
        )
            .into_response(),
    }
}

async fn get_wallet_tpsl() -> impl IntoResponse {
    Json(serde_json::json!({
        "tpsl": wallet_store::tpsl_settings(),
        "positions": wallet_store::list_positions(),
    }))
}

#[derive(Deserialize)]
struct TpSlBody {
    enabled: bool,
    take_profit_cents: f64,
    stop_loss_cents: f64,
    #[serde(default)]
    auto_order_enabled: bool,
    #[serde(default = "default_auto_order_min_cents")]
    auto_order_min_cents: f64,
    #[serde(default = "default_auto_order_max_cents")]
    auto_order_max_cents: f64,
}

fn default_auto_order_min_cents() -> f64 {
    10.0
}

fn default_auto_order_max_cents() -> f64 {
    95.0
}

async fn post_wallet_tpsl(Json(body): Json<TpSlBody>) -> impl IntoResponse {
    if body.take_profit_cents <= 0.0 || body.stop_loss_cents <= 0.0 {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "ok": false, "error": "止盈/止损幅度须大于 0" })),
        )
            .into_response();
    }
    if body.auto_order_min_cents <= 0.0 || body.auto_order_max_cents <= 0.0 {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "ok": false, "error": "自动下单价格区间须大于 0" })),
        )
            .into_response();
    }
    if body.auto_order_min_cents >= body.auto_order_max_cents {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "ok": false, "error": "自动下单下限须小于上限" })),
        )
            .into_response();
    }
    let settings = TpSlSettings {
        enabled: body.enabled,
        take_profit_cents: body.take_profit_cents,
        stop_loss_cents: body.stop_loss_cents,
        auto_order_enabled: body.auto_order_enabled,
        auto_order_min_cents: body.auto_order_min_cents,
        auto_order_max_cents: body.auto_order_max_cents,
    };
    wallet_store::update_tpsl(settings.clone());
    (
        StatusCode::OK,
        Json(serde_json::json!({ "ok": true, "tpsl": settings })),
    )
        .into_response()
}

#[derive(Deserialize)]
struct WalletDeriveApiBody {
    private_key: String,
    #[serde(default)]
    deposit_wallet: Option<String>,
}

async fn post_wallet_derive_api(Json(body): Json<WalletDeriveApiBody>) -> impl IntoResponse {
    if body.private_key.trim().is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "ok": false, "error": "私钥不能为空" })),
        )
            .into_response();
    }

    if let Some(addr) = body.deposit_wallet.as_deref() {
        if !addr.trim().is_empty() && addr.parse::<polymarket_client_sdk_v2::types::Address>().is_err() {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "ok": false, "error": "无效的钱包地址" })),
            )
                .into_response();
        }
    }

    match derive_api_credentials(&body.private_key).await {
        Ok(creds) => (
            StatusCode::OK,
            Json(serde_json::json!({
                "ok": true,
                "api_key": creds.api_key,
                "api_secret": creds.api_secret,
                "api_passphrase": creds.api_passphrase,
                "signer_address": creds.signer_address,
            })),
        )
            .into_response(),
        Err(err) => {
            let msg = if crate::net::is_clob_connect_error(&err) {
                format!("{err:#}\n\n{}", crate::net::clob_connect_hint())
            } else {
                format!("{err:#}")
            };
            (
                StatusCode::BAD_GATEWAY,
                Json(serde_json::json!({
                    "ok": false,
                    "error": format!("获取 API 凭证失败: {msg}"),
                })),
            )
                .into_response()
        }
    }
}

#[derive(Deserialize)]
struct WalletTestBody {
    private_key: String,
    deposit_wallet: String,
    #[serde(default)]
    api_key: Option<String>,
    #[serde(default)]
    api_secret: Option<String>,
    #[serde(default)]
    api_passphrase: Option<String>,
}

async fn post_wallet_test(
    State(state): State<AppState>,
    Json(body): Json<WalletTestBody>,
) -> impl IntoResponse {
    let deposit_wallet = match body.deposit_wallet.parse() {
        Ok(v) => v,
        Err(err) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "ok": false, "error": format!("无效的钱包地址: {err}") })),
            )
                .into_response();
        }
    };

    let creds = WalletCredentials {
        private_key: body.private_key,
        deposit_wallet,
        api_key: body.api_key.filter(|s| !s.trim().is_empty()),
        api_secret: body.api_secret.filter(|s| !s.trim().is_empty()),
        api_passphrase: body.api_passphrase.filter(|s| !s.trim().is_empty()),
    };

    match ClobSession::connect_wallet(&creds).await {
        Ok(session) => {
            let deposit_wallet = format!("{}", session.deposit_wallet());
            let signer_address = session
                .signer_address()
                .await
                .ok()
                .map(|a| format!("{a}"));
            *state.wallet.write().await = Some(session);
            wallet_store::persist_wallet(&creds);
            state
                .monitor
                .record_info(format!("钱包已连接: {deposit_wallet}"))
                .await;
            (
                StatusCode::OK,
                Json(serde_json::json!({
                    "ok": true,
                    "deposit_wallet": deposit_wallet,
                    "signer_address": signer_address,
                    "persistent": true,
                })),
            )
                .into_response()
        }
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({
                "ok": false,
                "error": format!("连接失败: {err:#}"),
            })),
        )
            .into_response(),
    }
}

async fn post_wallet_disconnect(State(state): State<AppState>) -> impl IntoResponse {
    *state.wallet.write().await = None;
    wallet_store::clear_wallet();
    state.monitor.record_info("钱包已断开").await;
    Json(serde_json::json!({ "ok": true }))
}

#[derive(Deserialize)]
struct WalletTradeBody {
    side: String,
    amount_usd: f64,
}

#[derive(Deserialize)]
struct WalletSellBody {
    side: String,
    /// 省略则卖出全部持仓
    size: Option<f64>,
    /// 指定 token 时卖出该 token 持仓（含历史轮次）
    #[serde(default)]
    token_id: Option<String>,
}

fn bid_for_side(side: &str, snap: &crate::monitor::DashboardSnapshot) -> Option<String> {
    match side.to_lowercase().as_str() {
        "up" => snap
            .best_bid
            .clone()
            .or_else(|| snap.up_price.clone()),
        "down" => snap
            .down_best_bid
            .clone()
            .or_else(|| snap.down_price.clone()),
        _ => None,
    }
}

fn market_for_side(side: &str, snap: &crate::monitor::DashboardSnapshot) -> Option<String> {
    match side.to_lowercase().as_str() {
        "up" => snap.up_price.clone(),
        "down" => snap.down_price.clone(),
        _ => None,
    }
}

async fn enrich_position(
    session: &ClobSession,
    pos: &mut crate::client::WalletPositionView,
    snap: &crate::monitor::DashboardSnapshot,
) {
    pos.entry_price = wallet_store::entry_price_for_token(&pos.token_id);

    let on_current_up = pos.token_id == snap.token_id;
    let on_current_down = snap.down_token_id.as_deref() == Some(pos.token_id.as_str());

    if on_current_up {
        pos.market_price = market_for_side("up", snap);
        pos.bid_price = bid_for_side("up", snap);
    } else if on_current_down {
        pos.market_price = market_for_side("down", snap);
        pos.bid_price = bid_for_side("down", snap);
    } else if let Ok((bid, ask)) = session.token_book_prices(&pos.token_id).await {
        pos.bid_price = bid.clone();
        pos.market_price = ask.or(bid);
    }

    if let Some(b) = pos.bid_price.as_ref() {
        if let (Ok(size), Ok(price)) = (Decimal::from_str(&pos.size), Decimal::from_str(b)) {
            let value = (size * price)
                .round_dp_with_strategy(2, RoundingStrategy::MidpointNearestEven);
            pos.value_usd = Some(value.normalize().to_string());
        }
    }
}

fn side_from_outcome(outcome: &str) -> &str {
    if outcome.to_lowercase().contains("down") {
        "down"
    } else {
        "up"
    }
}

fn enrich_orders(
    orders: &mut [crate::client::WalletOrderView],
    snap: &crate::monitor::DashboardSnapshot,
) {
    for order in orders.iter_mut() {
        let side = side_from_outcome(&order.outcome);
        order.market_price = market_for_side(side, snap);
    }
}

/// CLOB 订单 size 最多 2 位小数；市价买单名义金额至少 $1。
const MIN_BUY_NOTIONAL_USD: Decimal = dec!(1);

fn round_lot_size_down(size: Decimal) -> Decimal {
    size.round_dp_with_strategy(2, RoundingStrategy::ToZero)
}

fn round_lot_size_up(size: Decimal) -> Decimal {
    size.round_dp_with_strategy(2, RoundingStrategy::ToPositiveInfinity)
}

fn compute_buy_lot_size(amount: Decimal, price: Decimal) -> Result<Decimal, String> {
    if price <= Decimal::ZERO {
        return Err("价格无效".into());
    }
    if amount < MIN_BUY_NOTIONAL_USD {
        return Err(format!(
            "市价买单最低 ${MIN_BUY_NOTIONAL_USD}，当前 ${amount}"
        ));
    }

    let mut size = round_lot_size_down(amount / price);
    if size <= Decimal::ZERO {
        return Err("金额过小，请增加下单金额".into());
    }

    if size * price < MIN_BUY_NOTIONAL_USD {
        size = round_lot_size_up(MIN_BUY_NOTIONAL_USD / price);
    }

    if size <= Decimal::ZERO || size * price < MIN_BUY_NOTIONAL_USD {
        return Err(format!(
            "按当前价格 {price} 无法满足最低 ${MIN_BUY_NOTIONAL_USD} 名义金额"
        ));
    }

    Ok(size)
}

async fn post_wallet_trade(
    State(state): State<AppState>,
    Json(body): Json<WalletTradeBody>,
) -> impl IntoResponse {
    if body.amount_usd <= 0.0 {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "ok": false, "error": "金额必须大于 0" })),
        )
            .into_response();
    }

    let snap = state.monitor.snapshot().await;
    let (token_id_str, price_str, label) = match body.side.to_lowercase().as_str() {
        "up" => (
            snap.token_id.as_str(),
            snap.best_ask
                .as_deref()
                .or(snap.up_price.as_deref()),
            "Up",
        ),
        "down" => {
            let down_token = match snap.down_token_id.as_deref() {
                Some(v) if !v.is_empty() => v,
                _ => {
                    return (
                        StatusCode::BAD_REQUEST,
                        Json(serde_json::json!({
                            "ok": false,
                            "error": "当前市场无 Down token"
                        })),
                    )
                        .into_response();
                }
            };
            (
                down_token,
                snap.down_best_ask
                    .as_deref()
                    .or(snap.down_price.as_deref()),
                "Down",
            )
        }
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "ok": false, "error": "side 须为 up 或 down" })),
            )
                .into_response();
        }
    };

    let Some(price_raw) = price_str else {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({
                "ok": false,
                "error": format!("无法获取 {label} 价格，请稍后重试")
            })),
        )
            .into_response();
    };

    let price = match Decimal::from_str(price_raw) {
        Ok(v) if v > Decimal::ZERO => v,
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({
                    "ok": false,
                    "error": format!("无效价格: {price_raw}")
                })),
            )
                .into_response();
        }
    };

    // 买入价记录首页官网 Up/Down 价格，下单后不再变化。
    let entry_price_raw = match body.side.to_lowercase().as_str() {
        "up" => snap.up_price.as_deref().unwrap_or(price_raw),
        "down" => snap.down_price.as_deref().unwrap_or(price_raw),
        _ => price_raw,
    };

    let token_id = match token_id_str.parse::<U256>() {
        Ok(v) => v,
        Err(err) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({
                    "ok": false,
                    "error": format!("无效 token_id: {err}")
                })),
            )
                .into_response();
        }
    };

    let amount = match Decimal::try_from(body.amount_usd) {
        Ok(v) => v,
        Err(err) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({
                    "ok": false,
                    "error": format!("无效金额: {err}")
                })),
            )
                .into_response();
        }
    };

    let size = match compute_buy_lot_size(amount, price) {
        Ok(v) => v,
        Err(msg) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "ok": false, "error": msg })),
            )
                .into_response();
        }
    };

    let mut guard = state.wallet.write().await;
    let Some(session) = guard.as_mut() else {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({
                "ok": false,
                "error": "请先测试连接钱包"
            })),
        )
            .into_response();
    };

    match session.post_buy(token_id, price, size).await {
        Ok(order_id) => {
            let msg = format!(
                "买入 {label} ${:.2} @ {price} × {size} tokens (order {order_id})",
                body.amount_usd
            );
            state.monitor.record_order("Buy", &price.to_string(), &order_id, label).await;
            state.monitor.record_info(msg.clone()).await;

            wallet_store::upsert_buy_position(
                label,
                token_id_str,
                entry_price_raw,
                &size.to_string(),
            );

            (
                StatusCode::OK,
                Json(serde_json::json!({
                    "ok": true,
                    "order_id": order_id,
                    "side": label,
                    "price": price_raw,
                    "size": size.to_string(),
                    "amount_usd": body.amount_usd,
                })),
            )
                .into_response()
        }
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({
                "ok": false,
                "error": format!("下单失败: {err:#}"),
            })),
        )
            .into_response(),
    }
}

async fn post_wallet_sell(
    State(state): State<AppState>,
    Json(body): Json<WalletSellBody>,
) -> impl IntoResponse {
    let snap = state.monitor.snapshot().await;

    let mut guard = state.wallet.write().await;
    let Some(session) = guard.as_mut() else {
        return (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({
                "ok": false,
                "error": "请先连接钱包"
            })),
        )
            .into_response();
    };

    let (token_id_str, label) = if let Some(tid) = body.token_id.as_deref().filter(|s| !s.is_empty()) {
        let label = wallet_store::list_positions()
            .into_iter()
            .find(|p| p.token_id == tid)
            .map(|p| p.side)
            .unwrap_or_else(|| {
                if body.side.to_lowercase().contains("down") {
                    "Down".to_string()
                } else {
                    "Up".to_string()
                }
            });
        (tid.to_string(), label)
    } else {
        match body.side.to_lowercase().as_str() {
            "up" => (snap.token_id.clone(), "Up".to_string()),
            "down" => {
                let down_token = match snap.down_token_id.as_deref() {
                    Some(v) if !v.is_empty() => v.to_string(),
                    _ => {
                        return (
                            StatusCode::BAD_REQUEST,
                            Json(serde_json::json!({
                                "ok": false,
                                "error": "当前市场无 Down token"
                            })),
                        )
                            .into_response();
                    }
                };
                (down_token, "Down".to_string())
            }
            _ => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(serde_json::json!({ "ok": false, "error": "side 须为 up 或 down" })),
                )
                    .into_response();
            }
        }
    };

    let on_current_up = token_id_str == snap.token_id;
    let on_current_down = snap.down_token_id.as_deref() == Some(token_id_str.as_str());

    let (bid_raw, market_price_raw) = if on_current_up {
        (bid_for_side("up", &snap), market_for_side("up", &snap))
    } else if on_current_down {
        (bid_for_side("down", &snap), market_for_side("down", &snap))
    } else {
        match session.token_book_prices(&token_id_str).await {
            Ok((bid, ask)) => (bid.clone(), ask.or(bid)),
            Err(err) => {
                return (
                    StatusCode::BAD_GATEWAY,
                    Json(serde_json::json!({
                        "ok": false,
                        "error": format!("读取盘口失败: {err:#}")
                    })),
                )
                    .into_response();
            }
        }
    };

    let Some(bid_raw) = bid_raw else {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({
                "ok": false,
                "error": format!("无法获取 {label} 买一价，请稍后重试")
            })),
        )
            .into_response();
    };

    let bid = match Decimal::from_str(&bid_raw) {
        Ok(v) if v > Decimal::ZERO => v,
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({
                    "ok": false,
                    "error": format!("无效买一价: {bid_raw}")
                })),
            )
                .into_response();
        }
    };

    let market_price = market_price_raw
        .as_deref()
        .and_then(|p| Decimal::from_str(p).ok())
        .filter(|p| *p > Decimal::ZERO)
        .unwrap_or(bid);

    let token_id = match token_id_str.parse::<U256>() {
        Ok(v) => v,
        Err(err) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({
                    "ok": false,
                    "error": format!("无效 token_id: {err}")
                })),
            )
                .into_response();
        }
    };

    let held = match session.conditional_balance_shares(&token_id_str).await {
        Ok(v) => v,
        Err(err) => {
            return (
                StatusCode::BAD_GATEWAY,
                Json(serde_json::json!({
                    "ok": false,
                    "error": format!("读取持仓失败: {err:#}")
                })),
            )
                .into_response();
        }
    };

    if held <= Decimal::ZERO {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({
                "ok": false,
                "error": format!("无 {label} 持仓可卖")
            })),
        )
            .into_response();
    }

    let mut sell_size = match body.size {
        Some(v) if v > 0.0 => match Decimal::try_from(v) {
            Ok(s) => round_lot_size_down(s),
            Err(err) => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(serde_json::json!({
                        "ok": false,
                        "error": format!("无效数量: {err}")
                    })),
                )
                    .into_response();
            }
        },
        _ => round_lot_size_down(held),
    };

    if sell_size > held {
        sell_size = round_lot_size_down(held);
    }

    if sell_size <= Decimal::ZERO {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({
                "ok": false,
                "error": "卖出数量过小"
            })),
        )
            .into_response();
    }

    match session
        .post_sell_smart(token_id, bid, market_price, sell_size)
        .await
    {
        Ok((order_id, kind)) => {
            let price_used = if kind == "market" {
                market_price
            } else {
                bid
            };
            let msg = format!(
                "卖出 {label} @ {price_used} × {sell_size} ({kind}, order {order_id})"
            );
            state
                .monitor
                .record_order("Sell", &price_used.to_string(), &order_id, &label)
                .await;
            state.monitor.record_info(msg.clone()).await;
            wallet_store::remove_positions_for_token(&token_id_str);

            (
                StatusCode::OK,
                Json(serde_json::json!({
                    "ok": true,
                    "order_id": order_id,
                    "side": label,
                    "price": price_used.normalize().to_string(),
                    "size": sell_size.to_string(),
                    "order_kind": kind,
                })),
            )
                .into_response()
        }
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({
                "ok": false,
                "error": format!("卖单失败: {err:#}"),
            })),
        )
            .into_response(),
    }
}

#[derive(Deserialize, Serialize)]
struct PredictBody {
    open_price: f64,
    window_end_at: i64,
    #[serde(default)]
    window_start_at: Option<i64>,
    #[serde(default)]
    model_size: Option<String>,
    #[serde(default)]
    save_history: bool,
}

#[derive(Deserialize, Serialize)]
struct ChainlinkPredictBody {
    open_price: f64,
    window_end_at: i64,
    #[serde(default)]
    window_start_at: Option<i64>,
    #[serde(default)]
    method: Option<String>,
    #[serde(default)]
    save_history: bool,
}

async fn post_predict_record(
    State(state): State<AppState>,
    Json(body): Json<serde_json::Value>,
) -> impl IntoResponse {
    state.monitor.record_prediction(&body).await;
    Json(serde_json::json!({ "ok": true })).into_response()
}

async fn post_predict_history_clear(State(state): State<AppState>) -> impl IntoResponse {
    state.monitor.clear_prediction_history().await;
    Json(serde_json::json!({ "ok": true })).into_response()
}

async fn post_predict_chainlink(
    State(state): State<AppState>,
    Json(body): Json<ChainlinkPredictBody>,
) -> impl IntoResponse {
    let base = std::env::var("KRONOS_SERVICE_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:8788".into());
    let url = format!("{base}/predict/chainlink");

    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
    {
        Ok(c) => c,
        Err(err) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": format!("HTTP client: {err}") })),
            )
                .into_response();
        }
    };

    match client.post(&url).json(&body).send().await {
        Ok(resp) => {
            let status = resp.status();
            match resp.json::<serde_json::Value>().await {
                Ok(json) => {
                    if status.is_success() {
                        let monitor = state.monitor.clone();
                        let saved = json.clone();
                        let save_history = body.save_history;
                        tokio::spawn(async move {
                            if save_history {
                                monitor.record_prediction(&saved).await;
                            }
                        });
                    }
                    (status, Json(json)).into_response()
                }
                Err(err) => (
                    StatusCode::BAD_GATEWAY,
                    Json(serde_json::json!({ "error": format!("Chainlink 响应解析失败: {err}") })),
                )
                    .into_response(),
            }
        }
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({
                "error": format!("Chainlink 预测服务不可达: {err}"),
                "hint": "请确认 kronos-service 已启动"
            })),
        )
            .into_response(),
    }
}

async fn post_predict(State(state): State<AppState>, Json(body): Json<PredictBody>) -> impl IntoResponse {
    let base = std::env::var("KRONOS_SERVICE_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:8788".into());
    let url = format!("{base}/predict");

    let client = match reqwest::Client::builder().timeout(std::time::Duration::from_secs(300)).build() {
        Ok(c) => c,
        Err(err) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": format!("HTTP client: {err}") })),
            )
                .into_response();
        }
    };

    match client.post(&url).json(&body).send().await {
        Ok(resp) => {
            let status = resp.status();
            match resp.json::<serde_json::Value>().await {
                Ok(json) => {
                    if status.is_success() {
                        let monitor = state.monitor.clone();
                        let saved = json.clone();
                        let save_history = body.save_history;
                        tokio::spawn(async move {
                            if save_history {
                                monitor.record_prediction(&saved).await;
                            }
                        });
                    }
                    (status, Json(json)).into_response()
                }
                Err(err) => (
                    StatusCode::BAD_GATEWAY,
                    Json(serde_json::json!({ "error": format!("Kronos 响应解析失败: {err}") })),
                )
                    .into_response(),
            }
        }
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({
                "error": format!("Kronos 服务未启动或不可达: {err}"),
                "hint": "请运行: cd kronos-service && ./setup.sh && source .venv/bin/activate && uvicorn app:app --port 8788"
            })),
        )
            .into_response(),
    }
}

async fn ws_handler(ws: WebSocketUpgrade, State(state): State<AppState>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, state.monitor))
}

async fn handle_socket(socket: WebSocket, monitor: MonitorHandle) {
    let (mut sender, mut receiver) = socket.split();
    let mut updates = monitor.subscribe();

    if let Ok(initial) = serde_json::to_string(&monitor.snapshot().await) {
        if sender.send(Message::Text(initial.into())).await.is_err() {
            return;
        }
    }

    loop {
        tokio::select! {
            maybe_msg = receiver.next() => {
                match maybe_msg {
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Ok(Message::Ping(payload))) => {
                        if sender.send(Message::Pong(payload)).await.is_err() {
                            break;
                        }
                    }
                    Some(Err(_)) => break,
                    _ => {}
                }
            }
            maybe_update = updates.recv() => {
                match maybe_update {
                    Ok(json) => {
                        if sender.send(Message::Text(json.into())).await.is_err() {
                            break;
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(_) => break,
                }
            }
        }
    }
}
