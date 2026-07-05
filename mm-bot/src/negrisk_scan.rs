use std::sync::Arc;
use std::time::Duration;

use anyhow::{Context, Result};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use tokio::sync::{RwLock, Semaphore};
use tracing::{info, warn};

use crate::market::fetch_token_book;

const GAMMA: &str = "https://gamma-api.polymarket.com";
const PAGE_SIZE: u32 = 100;
const MAX_PAGES: u32 = 20;
const BOOK_CONCURRENCY: usize = 10;
const MAX_HIGH_CONVICTION_BOOKS: usize = 80;
const MAX_SUM_ARB_EVENTS: usize = 25;

/// 全腿 YES 最佳卖价之和低于此阈值时触发策略 1
const SUM_ARB_THRESHOLD: f64 = 0.995;
/// 策略 2：YES 价格区间（隐含胜率）
const HIGH_CONVICTION_MIN: f64 = 0.88;
const HIGH_CONVICTION_MAX: f64 = 0.992;
const MIN_LIQUIDITY_USD: f64 = 300.0;
const MIN_ASK_SIZE: f64 = 5.0;
/// 互斥选项 YES 价之和合理区间（唯一获胜者：各腿概率之和应 ≈ 1）
const EXCLUSIVE_SUM_MIN: f64 = 0.72;
const EXCLUSIVE_SUM_MAX: f64 = 1.12;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ScanLeg {
    pub question: String,
    pub slug: String,
    pub yes_token: String,
    pub best_ask: Option<f64>,
    pub ask_size: Option<f64>,
    pub midpoint: Option<f64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ScanOpportunity {
    pub strategy: String,
    pub strategy_label: String,
    pub event_id: String,
    pub event_title: String,
    pub event_slug: String,
    pub neg_risk: bool,
    pub market_question: Option<String>,
    pub market_slug: Option<String>,
    pub outcome_count: u32,
    pub sum_best_ask: Option<f64>,
    pub edge_pct: f64,
    pub best_price: Option<f64>,
    pub implied_win_rate_pct: f64,
    pub min_liquidity_usd: f64,
    pub volume_24h: f64,
    pub end_date: Option<String>,
    /// 市场结束时间（Unix 秒）
    pub end_at: Option<i64>,
    pub legs: Vec<ScanLeg>,
    pub polymarket_url: String,
    pub note: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct ScanSnapshot {
    pub status: String,
    pub started_at: Option<String>,
    pub finished_at: Option<String>,
    pub events_scanned: u32,
    pub markets_scanned: u32,
    pub opportunities: Vec<ScanOpportunity>,
    pub error: Option<String>,
}

#[derive(Clone)]
pub struct NegRiskScanHandle {
    inner: Arc<RwLock<ScanSnapshot>>,
}

impl NegRiskScanHandle {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(RwLock::new(ScanSnapshot {
                status: "idle".into(),
                ..Default::default()
            })),
        }
    }

    pub async fn snapshot(&self) -> ScanSnapshot {
        self.inner.read().await.clone()
    }

    pub async fn run_scan(&self, client: &reqwest::Client) {
        {
            let mut s = self.inner.write().await;
            s.status = "scanning".into();
            s.started_at = Some(Utc::now().to_rfc3339());
            s.finished_at = None;
            s.error = None;
            s.opportunities.clear();
            s.events_scanned = 0;
            s.markets_scanned = 0;
        }

        match scan_all_markets(client, self).await {
            Ok(result) => {
                let mut s = self.inner.write().await;
                s.status = "ready".into();
                s.finished_at = Some(Utc::now().to_rfc3339());
                s.events_scanned = result.events_scanned;
                s.markets_scanned = result.markets_scanned;
                s.opportunities = result.opportunities;
                info!(
                    events = result.events_scanned,
                    markets = result.markets_scanned,
                    hits = s.opportunities.len(),
                    "negrisk scan complete"
                );
            }
            Err(err) => {
                warn!(%err, "negrisk scan failed");
                let mut s = self.inner.write().await;
                s.status = "error".into();
                s.finished_at = Some(Utc::now().to_rfc3339());
                s.error = Some(format!("{err:#}"));
            }
        }
    }
}

struct ScanResult {
    events_scanned: u32,
    markets_scanned: u32,
    opportunities: Vec<ScanOpportunity>,
}

struct ParsedMarket {
    id: String,
    question: String,
    slug: String,
    yes_token: String,
    yes_gamma_price: f64,
    liquidity: f64,
    volume_24h: f64,
    end_date: Option<String>,
    active: bool,
}

struct ParsedEvent {
    id: String,
    title: String,
    slug: String,
    neg_risk: bool,
    volume_24h: f64,
    end_date: Option<String>,
    markets: Vec<ParsedMarket>,
}

pub async fn run_background_loop(handle: NegRiskScanHandle, client: reqwest::Client) {
    let interval_secs: u64 = std::env::var("NEGRISK_SCAN_INTERVAL_SECS")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(300);

    loop {
        handle.run_scan(&client).await;
        tokio::time::sleep(Duration::from_secs(interval_secs)).await;
    }
}

async fn scan_all_markets(
    client: &reqwest::Client,
    handle: &NegRiskScanHandle,
) -> Result<ScanResult> {
    let all_events = fetch_all_active_events(client).await?;

    let exclusive_groups: Vec<(&ParsedEvent, Vec<&ParsedMarket>)> = all_events
        .iter()
        .filter_map(|event| {
            let active = exclusive_negrisk_outcomes(event)?;
            Some((event, active))
        })
        .collect();

    let events_scanned = exclusive_groups.len() as u32;
    let markets_scanned: u32 = exclusive_groups
        .iter()
        .map(|(_, legs)| legs.len() as u32)
        .sum();

    {
        let mut s = handle.inner.write().await;
        s.events_scanned = events_scanned;
        s.markets_scanned = markets_scanned;
    }

    let mut opportunities = Vec::new();
    let book_sem = Arc::new(Semaphore::new(BOOK_CONCURRENCY));

    let mut sum_arb_candidates: Vec<(&ParsedEvent, Vec<&ParsedMarket>, f64)> = Vec::new();
    for (event, active) in &exclusive_groups {
        let gamma_sum: f64 = active.iter().map(|m| m.yes_gamma_price).sum();
        if gamma_sum >= SUM_ARB_THRESHOLD + 0.015 {
            continue;
        }
        sum_arb_candidates.push((*event, active.clone(), gamma_sum));
    }
    sum_arb_candidates.sort_by(|a, b| a.2.partial_cmp(&b.2).unwrap_or(std::cmp::Ordering::Equal));
    sum_arb_candidates.truncate(MAX_SUM_ARB_EVENTS);

    for (event, active, _) in sum_arb_candidates {
        if let Some(opp) = try_sum_arb(client, event, &active, &book_sem).await {
            opportunities.push(opp);
        }
    }

    let mut conviction_candidates: Vec<(&ParsedEvent, &ParsedMarket, u32)> = Vec::new();
    for (event, active) in &exclusive_groups {
        let outcome_count = active.len() as u32;

        for market in active.iter() {
            if market.yes_gamma_price < HIGH_CONVICTION_MIN
                || market.yes_gamma_price > HIGH_CONVICTION_MAX
            {
                continue;
            }
            if market.liquidity < MIN_LIQUIDITY_USD {
                continue;
            }
            let mut prices: Vec<f64> = active.iter().map(|m| m.yes_gamma_price).collect();
            prices.sort_by(|a, b| b.partial_cmp(a).unwrap_or(std::cmp::Ordering::Equal));
            if prices.len() >= 2 {
                let leader = prices[0];
                let second = prices[1];
                if (leader - second) < 0.05
                    && (market.yes_gamma_price - leader).abs() < 0.001
                {
                    continue;
                }
            }
            conviction_candidates.push((*event, *market, outcome_count));
        }
    }

    conviction_candidates.sort_by(|a, b| {
        let score_a = a.1.liquidity + a.1.volume_24h * 0.1;
        let score_b = b.1.liquidity + b.1.volume_24h * 0.1;
        score_b
            .partial_cmp(&score_a)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    conviction_candidates.truncate(MAX_HIGH_CONVICTION_BOOKS);

    for (event, market, outcome_count) in conviction_candidates {
        if let Some(opp) =
            try_high_conviction(client, event, market, outcome_count, &book_sem).await
        {
            opportunities.push(opp);
        }
    }

    opportunities.sort_by(|a, b| {
        match (a.end_at, b.end_at) {
            (Some(ea), Some(eb)) => ea
                .cmp(&eb)
                .then_with(|| {
                    b.edge_pct
                        .partial_cmp(&a.edge_pct)
                        .unwrap_or(std::cmp::Ordering::Equal)
                }),
            (None, Some(_)) => std::cmp::Ordering::Greater,
            (Some(_), None) => std::cmp::Ordering::Less,
            (None, None) => b
                .edge_pct
                .partial_cmp(&a.edge_pct)
                .unwrap_or(std::cmp::Ordering::Equal),
        }
    });
    opportunities.truncate(80);

    Ok(ScanResult {
        events_scanned,
        markets_scanned,
        opportunities,
    })
}

async fn fetch_all_active_events(client: &reqwest::Client) -> Result<Vec<ParsedEvent>> {
    let mut all = Vec::new();

    for page in 0..MAX_PAGES {
        let offset = page * PAGE_SIZE;
        let url = format!(
            "{GAMMA}/events?active=true&closed=false&limit={PAGE_SIZE}&offset={offset}"
        );
        let resp = client
            .get(&url)
            .send()
            .await
            .context("gamma events request")?;

        if !resp.status().is_success() {
            break;
        }

        let body = resp.text().await.context("gamma events body")?;
        let batch: Vec<GammaEvent> = match serde_json::from_str(&body) {
            Ok(v) => v,
            Err(_) => break,
        };

        if batch.is_empty() {
            break;
        }

        let batch_len = batch.len();
        for event in batch {
            if let Some(parsed) = parse_event(event) {
                all.push(parsed);
            }
        }

        if batch_len < PAGE_SIZE as usize {
            break;
        }
    }

    Ok(all)
}

fn parse_event(event: GammaEvent) -> Option<ParsedEvent> {
    let id = event.id?;
    let neg_risk = event.neg_risk.unwrap_or(false);
    if !neg_risk {
        return None;
    }

    let title = event.title.unwrap_or_else(|| "Untitled".into());
    let slug = event.slug.unwrap_or_default();

    let markets: Vec<ParsedMarket> = event
        .markets
        .into_iter()
        .filter_map(parse_market)
        .collect();

    if markets.is_empty() {
        return None;
    }

    Some(ParsedEvent {
        id,
        title,
        slug: slug.clone(),
        neg_risk: true,
        volume_24h: event.volume_24hr,
        end_date: event.end_date,
        markets,
    })
}

fn parse_market(m: GammaMarket) -> Option<ParsedMarket> {
    if m.closed.unwrap_or(false) || !m.active.unwrap_or(false) {
        return None;
    }
    if !m.enable_order_book.unwrap_or(true) {
        return None;
    }

    let outcomes_str = m.outcomes?;
    let tokens_str = m.clob_token_ids?;
    let prices_str = m.outcome_prices?;

    let outcomes: Vec<String> = serde_json::from_str(&outcomes_str).ok()?;
    let tokens: Vec<String> = serde_json::from_str(&tokens_str).ok()?;
    let prices: Vec<String> = serde_json::from_str(&prices_str).ok()?;

    let (yes_token, yes_price) = yes_outcome(&outcomes, &tokens, &prices)?;

    Some(ParsedMarket {
        id: m.id.unwrap_or_default(),
        question: m.question.unwrap_or_default(),
        slug: m.slug.unwrap_or_default(),
        yes_token,
        yes_gamma_price: yes_price,
        liquidity: m.liquidity_clob.or(m.liquidity).unwrap_or(0.0),
        volume_24h: m.volume_24hr.unwrap_or(0.0),
        end_date: m.end_date,
        active: true,
    })
}

fn parse_end_at(raw: &Option<String>) -> Option<i64> {
    let s = raw.as_deref()?.trim();
    if s.is_empty() {
        return None;
    }

    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(&s.replace('Z', "+00:00")) {
        return Some(dt.timestamp());
    }

    if let Ok(nd) = chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d") {
        return nd
            .and_hms_opt(23, 59, 59)
            .map(|n| n.and_utc().timestamp());
    }

    None
}

fn is_catch_all_outcome(question: &str) -> bool {
    let q = question.to_lowercase();
    const PATTERNS: &[&str] = &[
        "other",
        "none of the above",
        "none of the",
        "no one",
        "nobody",
        "someone else",
        "any other",
        "the field",
        "not listed",
        "something else",
    ];
    PATTERNS.iter().any(|p| q.contains(p))
}

/// NegRisk 互斥事件：仅一个子市场最终 YES，排除兜底项与概率和不完整的集合。
fn exclusive_negrisk_outcomes(event: &ParsedEvent) -> Option<Vec<&ParsedMarket>> {
    if !event.neg_risk {
        return None;
    }

    let active: Vec<&ParsedMarket> = event
        .markets
        .iter()
        .filter(|m| m.active && m.yes_gamma_price > 0.001)
        .filter(|m| !is_catch_all_outcome(&m.question))
        .collect();

    if active.len() < 2 {
        return None;
    }

    let prob_sum: f64 = active.iter().map(|m| m.yes_gamma_price).sum();
    if prob_sum < EXCLUSIVE_SUM_MIN || prob_sum > EXCLUSIVE_SUM_MAX {
        return None;
    }

    Some(active)
}

fn yes_outcome(
    outcomes: &[String],
    tokens: &[String],
    prices: &[String],
) -> Option<(String, f64)> {
    for (i, outcome) in outcomes.iter().enumerate() {
        if outcome.eq_ignore_ascii_case("yes") {
            let token = tokens.get(i)?.clone();
            let price = prices.get(i)?.parse::<f64>().unwrap_or(0.0);
            return Some((token, price));
        }
    }
    // negRisk 多选市场通常每个子市场都是 Yes/No，取第一个 token 作为 Yes 侧
    if outcomes.len() >= 2 && tokens.len() >= 1 {
        let price = prices.first()?.parse::<f64>().unwrap_or(0.0);
        return Some((tokens[0].clone(), price));
    }
    None
}

async fn fetch_yes_book(
    client: &reqwest::Client,
    token: &str,
    sem: &Arc<Semaphore>,
) -> (Option<f64>, Option<f64>, Option<f64>) {
    let _permit = match sem.acquire().await {
        Ok(p) => p,
        Err(_) => return (None, None, None),
    };

    match fetch_token_book(client, token).await {
        Ok(book) => {
            let best_ask = book.best_ask.and_then(|p| p.parse().ok());
            let ask_size = book
                .asks
                .first()
                .and_then(|(_, s)| s.parse().ok());
            let midpoint = book.midpoint.and_then(|p| p.parse().ok());
            (best_ask, ask_size, midpoint)
        }
        Err(_) => (None, None, None),
    }
}

async fn try_sum_arb(
    client: &reqwest::Client,
    event: &ParsedEvent,
    active: &[&ParsedMarket],
    sem: &Arc<Semaphore>,
) -> Option<ScanOpportunity> {
    let gamma_sum: f64 = active.iter().map(|m| m.yes_gamma_price).sum();
    if gamma_sum >= SUM_ARB_THRESHOLD + 0.02 {
        return None;
    }

    let mut handles = Vec::with_capacity(active.len());
    for m in active {
        let client = client.clone();
        let token = m.yes_token.clone();
        let sem = Arc::clone(sem);
        handles.push(tokio::spawn(async move {
            fetch_yes_book(&client, &token, &sem).await
        }));
    }

    let mut legs = Vec::new();
    let mut sum_ask = 0.0;
    let mut min_liq = f64::MAX;

    for (m, handle) in active.iter().zip(handles) {
        let (best_ask, ask_size, midpoint) = handle.await.ok().unwrap_or((None, None, None));
        let ask = best_ask.or(Some(m.yes_gamma_price))?;
        if ask <= 0.001 {
            return None;
        }
        sum_ask += ask;
        min_liq = min_liq.min(m.liquidity);
        legs.push(ScanLeg {
            question: m.question.clone(),
            slug: m.slug.clone(),
            yes_token: m.yes_token.clone(),
            best_ask,
            ask_size,
            midpoint,
        });
    }

    if sum_ask >= SUM_ARB_THRESHOLD {
        return None;
    }

    let edge_pct = (1.0 - sum_ask) * 100.0;
    if edge_pct < 0.3 {
        return None;
    }
    if min_liq < MIN_LIQUIDITY_USD {
        return None;
    }

    Some(ScanOpportunity {
        strategy: "sum_arb".into(),
        strategy_label: "全腿对冲套利".into(),
        event_id: event.id.clone(),
        event_title: event.title.clone(),
        event_slug: event.slug.clone(),
        neg_risk: true,
        market_question: None,
        market_slug: None,
        outcome_count: active.len() as u32,
        sum_best_ask: Some(sum_ask),
        edge_pct,
        best_price: None,
        implied_win_rate_pct: 99.9,
        min_liquidity_usd: min_liq,
        volume_24h: event.volume_24h,
        end_date: event.end_date.clone(),
        end_at: parse_end_at(&event.end_date),
        legs,
        polymarket_url: format!("https://polymarket.com/event/{}", event.slug),
        note: format!(
            "互斥 {} 选 1 · 买入全部 YES 腿总成本 {:.3} < $1",
            active.len(),
            sum_ask
        ),
    })
}

async fn try_high_conviction(
    client: &reqwest::Client,
    event: &ParsedEvent,
    market: &ParsedMarket,
    outcome_count: u32,
    sem: &Arc<Semaphore>,
) -> Option<ScanOpportunity> {
    if market.yes_gamma_price < HIGH_CONVICTION_MIN
        || market.yes_gamma_price > HIGH_CONVICTION_MAX
    {
        return None;
    }
    if market.liquidity < MIN_LIQUIDITY_USD {
        return None;
    }

    let (best_ask, ask_size, midpoint) =
        fetch_yes_book(client, &market.yes_token, sem).await;

    let price = best_ask.unwrap_or(market.yes_gamma_price);
    if price < HIGH_CONVICTION_MIN || price > HIGH_CONVICTION_MAX {
        return None;
    }

    let size = ask_size.unwrap_or(0.0);
    if size < MIN_ASK_SIZE && market.liquidity < MIN_LIQUIDITY_USD * 2.0 {
        return None;
    }

    let edge_pct = (1.0 - price) * 100.0;
    let implied = price * 100.0;

    Some(ScanOpportunity {
        strategy: "high_conviction".into(),
        strategy_label: "高确定性领头".into(),
        event_id: event.id.clone(),
        event_title: event.title.clone(),
        event_slug: event.slug.clone(),
        neg_risk: event.neg_risk,
        market_question: Some(market.question.clone()),
        market_slug: Some(market.slug.clone()),
        outcome_count,
        sum_best_ask: None,
        edge_pct,
        best_price: Some(price),
        implied_win_rate_pct: implied,
        min_liquidity_usd: market.liquidity,
        volume_24h: market.volume_24h.max(event.volume_24h),
        end_date: market.end_date.clone().or(event.end_date.clone()),
        end_at: parse_end_at(&market.end_date).or_else(|| parse_end_at(&event.end_date)),
        legs: vec![ScanLeg {
            question: market.question.clone(),
            slug: market.slug.clone(),
            yes_token: market.yes_token.clone(),
            best_ask,
            ask_size,
            midpoint,
        }],
        polymarket_url: format!("https://polymarket.com/event/{}", event.slug),
        note: format!(
            "互斥 NegRisk · YES @ {:.1}¢，隐含胜率 {:.1}%，组内 {} 选 1",
            price * 100.0,
            implied,
            outcome_count
        ),
    })
}

#[derive(Debug, Deserialize)]
struct GammaEvent {
    id: Option<String>,
    title: Option<String>,
    slug: Option<String>,
    #[serde(rename = "endDate")]
    end_date: Option<String>,
    #[serde(rename = "negRisk")]
    neg_risk: Option<bool>,
    #[serde(rename = "volume24hr", default, deserialize_with = "de_f64")]
    volume_24hr: f64,
    markets: Vec<GammaMarket>,
}

#[derive(Debug, Deserialize)]
struct GammaMarket {
    id: Option<String>,
    question: Option<String>,
    slug: Option<String>,
    #[serde(rename = "endDate")]
    end_date: Option<String>,
    active: Option<bool>,
    closed: Option<bool>,
    #[serde(rename = "enableOrderBook")]
    enable_order_book: Option<bool>,
    #[serde(default)]
    outcomes: Option<String>,
    #[serde(rename = "clobTokenIds", default)]
    clob_token_ids: Option<String>,
    #[serde(rename = "outcomePrices", default)]
    outcome_prices: Option<String>,
    #[serde(rename = "liquidityClob", default, deserialize_with = "de_opt_f64")]
    liquidity_clob: Option<f64>,
    #[serde(default, deserialize_with = "de_opt_f64")]
    liquidity: Option<f64>,
    #[serde(rename = "volume24hr", default, deserialize_with = "de_opt_f64")]
    volume_24hr: Option<f64>,
}

fn de_f64<'de, D>(deserializer: D) -> Result<f64, D::Error>
where
    D: serde::Deserializer<'de>,
{
    use serde::de::{self, Unexpected};
    use serde_json::Value;

    let v = Value::deserialize(deserializer)?;
    match v {
        Value::Number(n) => n
            .as_f64()
            .ok_or_else(|| de::Error::invalid_type(Unexpected::Other("number"), &"f64")),
        Value::String(s) => s
            .parse()
            .map_err(|_| de::Error::invalid_type(Unexpected::Str(&s), &"f64")),
        Value::Null => Ok(0.0),
        other => Err(de::Error::invalid_type(
            Unexpected::Other(&format!("{other:?}")),
            &"f64 or string",
        )),
    }
}

fn de_opt_f64<'de, D>(deserializer: D) -> Result<Option<f64>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    use serde::de::{self, Unexpected};
    use serde_json::Value;

    let v = Value::deserialize(deserializer)?;
    match v {
        Value::Null => Ok(None),
        Value::Number(n) => Ok(n.as_f64()),
        Value::String(s) => s
            .parse()
            .map(Some)
            .map_err(|_| de::Error::invalid_type(Unexpected::Str(&s), &"f64")),
        other => Err(de::Error::invalid_type(
            Unexpected::Other(&format!("{other:?}")),
            &"optional f64 or string",
        )),
    }
}
