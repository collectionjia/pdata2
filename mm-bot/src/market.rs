use anyhow::{Context, Result};
use chrono::{TimeZone, Utc};
use serde::Deserialize;

const GAMMA: &str = "https://gamma-api.polymarket.com";
const CLOB: &str = "https://clob.polymarket.com";
const CRYPTO_PRICE: &str = "https://polymarket.com/api/crypto/crypto-price";
/// 官网规则：价差 ≤ 0.10 显示 midpoint，否则显示 last trade
const WIDE_SPREAD_THRESHOLD: f64 = 0.10;

#[derive(Debug, Clone)]
pub struct OfficialPrice {
    pub price: String,
    pub source: &'static str,
}

#[derive(Debug, Clone)]
pub struct BtcCryptoPrice {
    pub open_price: f64,
    pub close_price: Option<f64>,
    pub completed: bool,
}

#[derive(Debug, Clone)]
pub struct Btc5mMarket {
    pub slug: String,
    pub title: String,
    pub window_start: u64,
    pub up_token: String,
    pub down_token: String,
    pub up_price: String,
    pub down_price: String,
    pub end_date: Option<String>,
}

#[derive(Debug, Clone)]
pub struct TokenBook {
    pub midpoint: Option<String>,
    pub best_bid: Option<String>,
    pub best_ask: Option<String>,
    pub spread: Option<String>,
    pub bids: Vec<(String, String)>,
    pub asks: Vec<(String, String)>,
}

pub fn btc_5m_slug(at: u64) -> String {
    let window = (at / 300) * 300;
    format!("btc-updown-5m-{window}")
}

pub async fn resolve_btc_5m(client: &reqwest::Client) -> Result<Btc5mMarket> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)?
        .as_secs();

    for offset in [0i64, -300, 300] {
        let at = (now as i64 + offset).max(0) as u64;
        let slug = btc_5m_slug(at);
        if let Ok(market) = fetch_btc_5m_by_slug(client, &slug).await {
            return Ok(market);
        }
    }

    anyhow::bail!("no active BTC 5m market found")
}

async fn fetch_btc_5m_by_slug(client: &reqwest::Client, slug: &str) -> Result<Btc5mMarket> {
    let url = format!("{GAMMA}/events?slug={slug}");
    let events: Vec<GammaEvent> = client.get(&url).send().await?.json().await?;
    let event = events.into_iter().next().context("event not found")?;

    if event.closed.unwrap_or(false) || !event.active.unwrap_or(false) {
        anyhow::bail!("event inactive");
    }

    let market = event
        .markets
        .into_iter()
        .next()
        .context("market not found")?;

    let outcomes: Vec<String> = serde_json::from_str(&market.outcomes).context("outcomes")?;
    let tokens: Vec<String> = serde_json::from_str(&market.clob_token_ids).context("tokens")?;
    let prices: Vec<String> = serde_json::from_str(&market.outcome_prices).context("prices")?;

    let mut up_token = tokens.first().cloned().unwrap_or_default();
    let mut down_token = tokens.get(1).cloned().unwrap_or_default();
    let mut up_price = prices.first().cloned().unwrap_or_else(|| "0".into());
    let mut down_price = prices.get(1).cloned().unwrap_or_else(|| "0".into());

    for (outcome, token, price) in outcomes
        .iter()
        .zip(tokens.iter())
        .zip(prices.iter())
        .map(|((o, t), p)| (o.as_str(), t.as_str(), p.as_str()))
    {
        if outcome.eq_ignore_ascii_case("up") {
            up_token = token.to_string();
            up_price = price.to_string();
        } else if outcome.eq_ignore_ascii_case("down") {
            down_token = token.to_string();
            down_price = price.to_string();
        }
    }

    let window_start = slug
        .rsplit('-')
        .next()
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);

    Ok(Btc5mMarket {
        slug: slug.to_string(),
        title: event.title.unwrap_or_else(|| slug.to_string()),
        window_start,
        up_token,
        down_token,
        up_price,
        down_price,
        end_date: market.end_date,
    })
}

fn window_iso_range(window_start: u64) -> (String, String) {
    let start = Utc
        .timestamp_opt(window_start as i64, 0)
        .single()
        .expect("valid window start");
    let end = Utc
        .timestamp_opt((window_start + 300) as i64, 0)
        .single()
        .expect("valid window end");
    (
        start.format("%Y-%m-%dT%H:%M:%SZ").to_string(),
        end.format("%Y-%m-%dT%H:%M:%SZ").to_string(),
    )
}

pub async fn fetch_btc_crypto_price(
    client: &reqwest::Client,
    window_start: u64,
) -> Result<BtcCryptoPrice> {
    let (event_start, end_date) = window_iso_range(window_start);
    let resp: CryptoPriceResp = client
        .get(CRYPTO_PRICE)
        .query(&[
            ("symbol", "BTC"),
            ("eventStartTime", event_start.as_str()),
            ("variant", "fiveminute"),
            ("endDate", end_date.as_str()),
        ])
        .send()
        .await?
        .json()
        .await?;

    let open_price = parse_api_price(resp.open_price)
        .filter(|p| *p > 0.0)
        .context("crypto-price openPrice missing or zero")?;

    Ok(BtcCryptoPrice {
        open_price,
        close_price: resp.close_price.and_then(parse_api_price),
        completed: resp.completed,
    })
}

/// 窗口结束后用 Polymarket crypto-price 的 closePrice 作为实际结束价。
pub fn settlement_close_price(window_start: u64, crypto: &BtcCryptoPrice) -> Option<f64> {
    let close = crypto.close_price?;
    let window_end = window_start as i64 + 300;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_secs() as i64;
    if crypto.completed || now >= window_end {
        Some(close)
    } else {
        None
    }
}

fn parse_api_price(v: serde_json::Value) -> Option<f64> {
    match v {
        serde_json::Value::Number(n) => n.as_f64(),
        serde_json::Value::String(s) => s.parse().ok(),
        _ => None,
    }
}

pub async fn fetch_official_display_price(
    client: &reqwest::Client,
    token_id: &str,
) -> Result<OfficialPrice> {
    let midpoint: MidpointResp = client
        .get(format!("{CLOB}/midpoint?token_id={token_id}"))
        .send()
        .await?
        .json()
        .await?;

    let spread: SpreadResp = client
        .get(format!("{CLOB}/spread?token_id={token_id}"))
        .send()
        .await?
        .json()
        .await?;

    let spread_val: f64 = spread.spread.parse().unwrap_or(0.0);

    if spread_val > WIDE_SPREAD_THRESHOLD {
        let last: LastTradeResp = client
            .get(format!("{CLOB}/last-trade-price?token_id={token_id}"))
            .send()
            .await?
            .json()
            .await?;
        return Ok(OfficialPrice {
            price: last.price,
            source: "last_trade",
        });
    }

    Ok(OfficialPrice {
        price: midpoint.mid,
        source: "midpoint",
    })
}

pub async fn fetch_both_official_prices(
    client: &reqwest::Client,
    up_token: &str,
    down_token: &str,
) -> Result<(OfficialPrice, OfficialPrice)> {
    let up = fetch_official_display_price(client, up_token);
    let down = fetch_official_display_price(client, down_token);
    tokio::try_join!(up, down)
}

pub async fn fetch_both_token_books(
    client: &reqwest::Client,
    up_token: &str,
    down_token: &str,
) -> Result<(TokenBook, TokenBook)> {
    let up = fetch_token_book(client, up_token);
    let down = fetch_token_book(client, down_token);
    tokio::try_join!(up, down)
}

pub async fn fetch_token_book(client: &reqwest::Client, token_id: &str) -> Result<TokenBook> {
    let book: ClobBook = client
        .get(format!("{CLOB}/book?token_id={token_id}"))
        .send()
        .await?
        .json()
        .await?;

    let midpoint: MidpointResp = client
        .get(format!("{CLOB}/midpoint?token_id={token_id}"))
        .send()
        .await?
        .json()
        .await?;

    let spread: SpreadResp = client
        .get(format!("{CLOB}/spread?token_id={token_id}"))
        .send()
        .await?
        .json()
        .await?;

    let bids: Vec<(String, String)> = book
        .bids
        .iter()
        .rev()
        .take(8)
        .map(|l| (l.price.clone(), l.size.clone()))
        .collect();
    let asks: Vec<(String, String)> = book
        .asks
        .iter()
        .take(8)
        .map(|l| (l.price.clone(), l.size.clone()))
        .collect();

    Ok(TokenBook {
        midpoint: Some(midpoint.mid),
        best_bid: bids.first().map(|(p, _)| p.clone()),
        best_ask: asks.first().map(|(p, _)| p.clone()),
        spread: Some(spread.spread),
        bids,
        asks,
    })
}

#[derive(Debug, Deserialize)]
struct CryptoPriceResp {
    #[serde(rename = "openPrice")]
    open_price: serde_json::Value,
    #[serde(rename = "closePrice")]
    close_price: Option<serde_json::Value>,
    completed: bool,
}

#[derive(Debug, Deserialize)]
struct GammaEvent {
    title: Option<String>,
    active: Option<bool>,
    closed: Option<bool>,
    markets: Vec<GammaMarket>,
}

#[derive(Debug, Deserialize)]
struct GammaMarket {
    #[serde(rename = "outcomes")]
    outcomes: String,
    #[serde(rename = "clobTokenIds")]
    clob_token_ids: String,
    #[serde(rename = "outcomePrices")]
    outcome_prices: String,
    #[serde(rename = "endDate")]
    end_date: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ClobBook {
    bids: Vec<ClobLevel>,
    asks: Vec<ClobLevel>,
}

#[derive(Debug, Deserialize)]
struct ClobLevel {
    price: String,
    size: String,
}

#[derive(Debug, Deserialize)]
struct MidpointResp {
    mid: String,
}

#[derive(Debug, Deserialize)]
struct SpreadResp {
    spread: String,
}

#[derive(Debug, Deserialize)]
struct LastTradeResp {
    price: String,
}
