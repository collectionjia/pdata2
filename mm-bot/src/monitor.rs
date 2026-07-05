use std::sync::Arc;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tokio::sync::{broadcast, RwLock};

const MAX_EVENTS: usize = 50;
const MAX_PREDICTION_HISTORY: usize = 300;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PredictionRecord {
    pub id: String,
    pub window_end_at: i64,
    pub window_start_at: Option<i64>,
    pub market_slug: Option<String>,
    pub market_title: Option<String>,
    pub window_start_price: f64,
    pub predicted_close: f64,
    pub diff: f64,
    pub direction: String,
    pub direction_cn: String,
    pub model_size: String,
    pub model_label: String,
    pub pred_len: u32,
    pub generated_at: String,
    #[serde(default = "default_prediction_source")]
    pub source: String,
    #[serde(default)]
    pub method: Option<String>,
    /// 窗口实际结束价（结算后填入）
    #[serde(default)]
    pub actual_close: Option<f64>,
    /// 预测方向是否命中（None = 尚未结算）
    #[serde(default)]
    pub hit: Option<bool>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BookLevel {
    pub price: String,
    pub size: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct EventLog {
    pub time: String,
    pub kind: String,
    pub message: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DashboardSnapshot {
    pub status: String,
    pub started_at: String,
    pub market_title: Option<String>,
    pub market_slug: Option<String>,
    pub up_price: Option<String>,
    pub down_price: Option<String>,
    pub token_id: String,
    pub down_token_id: Option<String>,
    pub deposit_wallet: String,
    pub spread: String,
    pub order_size: String,
    pub inventory: String,
    pub fair: Option<String>,
    pub bid: Option<String>,
    pub ask: Option<String>,
    pub best_bid: Option<String>,
    pub best_ask: Option<String>,
    pub mid: Option<String>,
    pub bids: Vec<BookLevel>,
    pub asks: Vec<BookLevel>,
    pub down_best_bid: Option<String>,
    pub down_best_ask: Option<String>,
    pub down_mid: Option<String>,
    pub down_bids: Vec<BookLevel>,
    pub down_asks: Vec<BookLevel>,
    pub quote_count: u64,
    pub fill_count: u64,
    pub last_quote_at: Option<String>,
    pub last_event_at: Option<String>,
    /// Unix 秒，当前 5 分钟窗口结束时间
    pub window_end_at: Option<i64>,
    /// BTC 窗口开盘价（Polymarket crypto-price API）
    pub btc_open_price: Option<String>,
    /// BTC 当前价（窗口内 closePrice，进行中可能为空）
    pub btc_current_price: Option<String>,
    pub events: Vec<EventLog>,
    pub prediction_history: Vec<PredictionRecord>,
}

impl DashboardSnapshot {
    pub fn new(
        token_id: impl Into<String>,
        deposit_wallet: impl Into<String>,
        spread: impl Into<String>,
        order_size: impl Into<String>,
    ) -> Self {
        Self {
            status: "starting".into(),
            started_at: Utc::now().to_rfc3339(),
            market_title: None,
            market_slug: None,
            up_price: None,
            down_price: None,
            token_id: token_id.into(),
            down_token_id: None,
            deposit_wallet: deposit_wallet.into(),
            spread: spread.into(),
            order_size: order_size.into(),
            inventory: "0".into(),
            fair: None,
            bid: None,
            ask: None,
            best_bid: None,
            best_ask: None,
            mid: None,
            bids: Vec::new(),
            asks: Vec::new(),
            down_best_bid: None,
            down_best_ask: None,
            down_mid: None,
            down_bids: Vec::new(),
            down_asks: Vec::new(),
            quote_count: 0,
            fill_count: 0,
            last_quote_at: None,
            last_event_at: None,
            window_end_at: None,
            btc_open_price: None,
            btc_current_price: None,
            events: Vec::new(),
            prediction_history: Vec::new(),
        }
    }
}

#[derive(Clone)]
pub struct MonitorHandle {
    state: Arc<RwLock<DashboardSnapshot>>,
    tx: broadcast::Sender<String>,
}

impl MonitorHandle {
    pub fn new(snapshot: DashboardSnapshot) -> Self {
        let (tx, _) = broadcast::channel(64);
        Self {
            state: Arc::new(RwLock::new(snapshot)),
            tx,
        }
    }

    pub async fn init_prediction_history(&self) {
        let records = crate::prediction_store::load();
        if records.is_empty() {
            return;
        }
        let mut s = self.state.write().await;
        s.prediction_history = records;
        drop(s);
        self.publish().await;
    }

    pub async fn snapshot(&self) -> DashboardSnapshot {
        self.state.read().await.clone()
    }

    pub fn subscribe(&self) -> broadcast::Receiver<String> {
        self.tx.subscribe()
    }

    async fn publish(&self) {
        let json = match serde_json::to_string(&self.snapshot().await) {
            Ok(v) => v,
            Err(_) => return,
        };
        let _ = self.tx.send(json);
    }

    pub async fn set_market_meta(
        &self,
        title: &str,
        slug: &str,
        up_price: &str,
        down_price: &str,
        up_token: &str,
        down_token: &str,
    ) {
        let mut s = self.state.write().await;
        let slug_changed = s.market_slug.as_deref() != Some(slug);
        s.market_title = Some(title.to_string());
        s.market_slug = Some(slug.to_string());
        s.up_price = Some(up_price.to_string());
        s.down_price = Some(down_price.to_string());
        s.token_id = up_token.to_string();
        s.down_token_id = Some(down_token.to_string());
        s.window_end_at = window_end_from_slug(slug);
        if slug_changed {
            s.btc_open_price = None;
            s.btc_current_price = None;
        }
        s.last_event_at = Some(Utc::now().to_rfc3339());
        drop(s);
        self.publish().await;
    }

    pub async fn update_btc_prices(&self, open: f64, close: Option<f64>) {
        if open <= 0.0 {
            return;
        }
        let mut s = self.state.write().await;
        s.btc_open_price = Some(format!("{open:.2}"));
        if let Some(p) = close.filter(|p| *p > 0.0) {
            s.btc_current_price = Some(format!("{p:.2}"));
        }
        s.last_event_at = Some(Utc::now().to_rfc3339());
        drop(s);
        self.publish().await;
    }

    pub async fn set_running(&self) {
        let mut s = self.state.write().await;
        s.status = "running".into();
        drop(s);
        self.publish().await;
    }

    pub async fn set_stopping(&self) {
        let mut s = self.state.write().await;
        s.status = "stopping".into();
        drop(s);
        self.publish().await;
    }

    pub async fn update_orderbook(
        &self,
        bids: Vec<BookLevel>,
        asks: Vec<BookLevel>,
        fair: Option<String>,
        bid: Option<String>,
        ask: Option<String>,
    ) {
        let mut s = self.state.write().await;
        s.bids = bids;
        s.asks = asks;
        s.best_bid = bid.clone().or_else(|| s.bids.first().map(|l| l.price.clone()));
        s.best_ask = ask.clone().or_else(|| s.asks.first().map(|l| l.price.clone()));
        s.mid = fair.clone().or_else(|| mid_from_book(&s.best_bid, &s.best_ask));
        s.fair = fair;
        s.bid = bid;
        s.ask = ask;
        s.last_event_at = Some(Utc::now().to_rfc3339());
        drop(s);
        self.publish().await;
    }

    pub async fn update_down_orderbook(
        &self,
        bids: Vec<BookLevel>,
        asks: Vec<BookLevel>,
        mid: Option<String>,
        bid: Option<String>,
        ask: Option<String>,
    ) {
        let mut s = self.state.write().await;
        s.down_bids = bids;
        s.down_asks = asks;
        s.down_best_bid = bid.clone().or_else(|| s.down_bids.first().map(|l| l.price.clone()));
        s.down_best_ask = ask.clone().or_else(|| s.down_asks.first().map(|l| l.price.clone()));
        s.down_mid = mid.or_else(|| mid_from_book(&s.down_best_bid, &s.down_best_ask));
        s.last_event_at = Some(Utc::now().to_rfc3339());
        drop(s);
        self.publish().await;
    }

    pub async fn update_inventory(&self, inventory: &str) {
        let mut s = self.state.write().await;
        s.inventory = inventory.to_string();
        s.last_event_at = Some(Utc::now().to_rfc3339());
        drop(s);
        self.publish().await;
    }

    pub async fn record_requote(
        &self,
        fair: &str,
        bid: &str,
        ask: &str,
        inventory: &str,
    ) {
        let mut s = self.state.write().await;
        s.fair = Some(fair.to_string());
        s.bid = Some(bid.to_string());
        s.ask = Some(ask.to_string());
        s.inventory = inventory.to_string();
        s.quote_count += 1;
        let now = Utc::now();
        s.last_quote_at = Some(now.to_rfc3339());
        s.last_event_at = Some(now.to_rfc3339());
        push_event(
            &mut s,
            now,
            "requote",
            format!("买价 {bid} / 卖价 {ask}（公允 {fair}）"),
        );
        drop(s);
        self.publish().await;
    }

    pub async fn record_fill(&self, side: &str, price: &str, size: &str, trade_id: &str) {
        let side_cn = match side {
            "Buy" | "Side::Buy" => "买入",
            "Sell" | "Side::Sell" => "卖出",
            other if other.contains("Buy") => "买入",
            other if other.contains("Sell") => "卖出",
            other => other,
        };
        let mut s = self.state.write().await;
        s.fill_count += 1;
        let now = Utc::now();
        s.last_event_at = Some(now.to_rfc3339());
        push_event(
            &mut s,
            now,
            "fill",
            format!("{side_cn} {size} @ {price}（{trade_id}）"),
        );
        drop(s);
        self.publish().await;
    }

    pub async fn record_order(&self, side: &str, price: &str, order_id: &str, msg_type: &str) {
        let mut s = self.state.write().await;
        let now = Utc::now();
        s.last_event_at = Some(now.to_rfc3339());
        push_event(
            &mut s,
            now,
            "order",
            format!("{msg_type} {side} @ {price} ({order_id})"),
        );
        drop(s);
        self.publish().await;
    }

    pub async fn record_info(&self, message: impl Into<String>) {
        let mut s = self.state.write().await;
        let now = Utc::now();
        s.last_event_at = Some(now.to_rfc3339());
        push_event(&mut s, now, "info", message.into());
        drop(s);
        self.publish().await;
    }

    pub async fn record_prediction(&self, payload: &serde_json::Value) {
        if !is_allowed_history_prediction(payload) {
            return;
        }

        let snap = self.state.read().await;
        let market_slug = snap.market_slug.clone();
        let market_title = snap.market_title.clone();
        drop(snap);

        let Some(record) = prediction_from_json(payload, market_slug, market_title) else {
            return;
        };

        let mut s = self.state.write().await;
        s.prediction_history.retain(|r| {
            !same_prediction_slot(r, &record)
        });
        s.prediction_history.insert(0, record);
        s.prediction_history.truncate(MAX_PREDICTION_HISTORY);
        let history = s.prediction_history.clone();
        let latest = s.prediction_history[0].clone();
        let now = Utc::now();
        s.last_event_at = Some(now.to_rfc3339());
        push_event(
            &mut s,
            now,
            "info",
            format!(
                "Kronos 预测 {} → {} ({})",
                format_usd(latest.window_start_price),
                format_usd(latest.predicted_close),
                latest.direction_cn
            ),
        );
        drop(s);

        crate::prediction_store::save(&history);
        self.publish().await;
    }

    pub async fn clear_prediction_history(&self) {
        let mut s = self.state.write().await;
        s.prediction_history.clear();
        drop(s);
        crate::prediction_store::save(&[]);
        self.publish().await;
    }

    /// 用窗口实际结束价结算该轮所有预测，并写入是否命中。
    pub async fn settle_predictions(&self, window_end_at: i64, actual_close: f64) {
        let mut s = self.state.write().await;
        let mut changed = false;
        for record in &mut s.prediction_history {
            if record.window_end_at != window_end_at {
                continue;
            }
            if record.hit.is_some() {
                continue;
            }
            record.actual_close = Some(actual_close);
            let actual_up = actual_close >= record.window_start_price;
            let predicted_up = record.direction.eq_ignore_ascii_case("up");
            record.hit = Some(predicted_up == actual_up);
            changed = true;
        }
        if !changed {
            return;
        }
        let history = s.prediction_history.clone();
        drop(s);
        crate::prediction_store::save(&history);
        self.publish().await;
    }

    /// 对已过窗口、尚未结算的预测，从 Polymarket crypto-price API 拉取 closePrice 并回填。
    pub async fn try_settle_pending(&self, client: &reqwest::Client) {
        use std::collections::HashSet;

        let now = chrono::Utc::now().timestamp();
        let windows: Vec<i64> = {
            let s = self.state.read().await;
            s.prediction_history
                .iter()
                .filter(|r| r.hit.is_none() && r.window_end_at <= now)
                .map(|r| r.window_end_at)
                .collect::<HashSet<_>>()
                .into_iter()
                .collect()
        };

        for window_end in windows {
            let window_start = (window_end - 300) as u64;
            let Ok(crypto) =
                crate::market::fetch_btc_crypto_price(client, window_start).await
            else {
                continue;
            };
            if let Some(close) = crate::market::settlement_close_price(window_start, &crypto) {
                self.settle_predictions(window_end, close).await;
            }
        }
    }
}

fn mid_from_book(best_bid: &Option<String>, best_ask: &Option<String>) -> Option<String> {
    match (best_bid, best_ask) {
        (Some(b), Some(a)) => Some(format!(
            "{:.4}",
            (b.parse::<f64>().unwrap_or(0.0) + a.parse::<f64>().unwrap_or(0.0)) / 2.0
        )),
        _ => None,
    }
}

fn push_event(snapshot: &mut DashboardSnapshot, at: DateTime<Utc>, kind: &str, message: String) {
    snapshot.events.insert(
        0,
        EventLog {
            time: at.format("%H:%M:%S").to_string(),
            kind: kind.to_string(),
            message,
        },
    );
    snapshot.events.truncate(MAX_EVENTS);
}

fn window_end_from_slug(slug: &str) -> Option<i64> {
    let start: i64 = slug.rsplit('-').next()?.parse().ok()?;
    Some(start + 300)
}

fn json_f64(v: &serde_json::Value, key: &str) -> Option<f64> {
    v.get(key).and_then(|x| x.as_f64())
}

fn json_str(v: &serde_json::Value, key: &str) -> Option<String> {
    v.get(key).and_then(|x| x.as_str()).map(str::to_string)
}

fn json_i64(v: &serde_json::Value, key: &str) -> Option<i64> {
    v.get(key).and_then(|x| x.as_i64())
}

fn json_u64_as_u32(v: &serde_json::Value, key: &str) -> Option<u32> {
    v.get(key).and_then(|x| x.as_u64()).map(|n| n as u32)
}

fn format_usd(v: f64) -> String {
    format!("${v:.2}")
}

fn default_prediction_source() -> String {
    "kronos".into()
}

fn is_allowed_history_prediction(payload: &serde_json::Value) -> bool {
    let source = json_str(payload, "source")
        .unwrap_or_default()
        .to_lowercase();
    let method = json_str(payload, "method")
        .unwrap_or_default()
        .to_lowercase();
    match source.as_str() {
        "chainlink" => matches!(method.as_str(), "linear" | "ewma" | "revert"),
        "hybrid" => matches!(method.as_str(), "blend_avg" | "blend_ewma" | "blend_consensus"),
        _ => false,
    }
}

fn same_prediction_slot(a: &PredictionRecord, b: &PredictionRecord) -> bool {
    a.window_end_at == b.window_end_at
        && a.source.eq_ignore_ascii_case(&b.source)
        && a.method.as_deref() == b.method.as_deref()
}

fn prediction_from_json(
    payload: &serde_json::Value,
    market_slug: Option<String>,
    market_title: Option<String>,
) -> Option<PredictionRecord> {
    let window_end_at = json_i64(payload, "window_end_at")?;
    let window_start_price =
        json_f64(payload, "window_start_price").or_else(|| json_f64(payload, "open_price"))?;
    let predicted_close = json_f64(payload, "predicted_close")
        .or_else(|| json_f64(payload, "window_end_price"))?;
    let diff = json_f64(payload, "diff").unwrap_or(predicted_close - window_start_price);
    let direction = json_str(payload, "direction").unwrap_or_else(|| {
        if diff >= 0.0 {
            "Up".into()
        } else {
            "Down".into()
        }
    });
    let direction_cn = json_str(payload, "direction_cn").unwrap_or_else(|| {
        if direction.eq_ignore_ascii_case("up") {
            "上涨 (Up)".into()
        } else {
            "下跌 (Down)".into()
        }
    });

    Some(PredictionRecord {
        id: uuid::Uuid::new_v4().to_string(),
        window_end_at,
        window_start_at: json_i64(payload, "window_start_at"),
        market_slug,
        market_title,
        window_start_price,
        predicted_close,
        diff,
        direction,
        direction_cn,
        model_size: json_str(payload, "model_size").unwrap_or_else(|| "mini".into()),
        model_label: json_str(payload, "model_label")
            .or_else(|| json_str(payload, "model"))
            .unwrap_or_else(|| "Kronos".into()),
        pred_len: json_u64_as_u32(payload, "pred_len").unwrap_or(0),
        generated_at: json_str(payload, "generated_at")
            .unwrap_or_else(|| Utc::now().to_rfc3339()),
        source: json_str(payload, "source").unwrap_or_else(|| "kronos".into()),
        method: json_str(payload, "method").or_else(|| json_str(payload, "model_size")),
        actual_close: None,
        hit: None,
    })
}
