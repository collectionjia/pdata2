use std::time::Duration;

use anyhow::Result;
use tokio::time;
use tracing::info;

use crate::market::{
    fetch_both_official_prices, fetch_both_token_books, fetch_btc_crypto_price, resolve_btc_5m,
    settlement_close_price, TokenBook,
};
use crate::monitor::{BookLevel, DashboardSnapshot, MonitorHandle};
use crate::negrisk_scan::{run_background_loop, NegRiskScanHandle};
use crate::server;

fn book_levels(book: &TokenBook) -> (Vec<BookLevel>, Vec<BookLevel>) {
    let bids = book
        .bids
        .iter()
        .map(|(p, s)| BookLevel {
            price: p.clone(),
            size: s.clone(),
        })
        .collect();
    let asks = book
        .asks
        .iter()
        .map(|(p, s)| BookLevel {
            price: p.clone(),
            size: s.clone(),
        })
        .collect();
    (bids, asks)
}

fn window_start_from_slug(slug: &str) -> Option<u64> {
    slug.rsplit('-').next()?.parse().ok()
}

async fn maybe_settle_window(
    monitor: &MonitorHandle,
    client: &reqwest::Client,
    window_start: u64,
) {
    if let Ok(crypto) = fetch_btc_crypto_price(client, window_start).await {
        if let Some(close) = settlement_close_price(window_start, &crypto) {
            monitor
                .settle_predictions(window_start as i64 + 300, close)
                .await;
        }
    }
}

async fn push_market_snapshot(
    monitor: &MonitorHandle,
    market: &crate::market::Btc5mMarket,
    client: &reqwest::Client,
) {
    let (up_official, down_official) =
        fetch_both_official_prices(client, &market.up_token, &market.down_token)
            .await
            .unwrap_or((
                crate::market::OfficialPrice {
                    price: market.up_price.clone(),
                    source: "gamma",
                },
                crate::market::OfficialPrice {
                    price: market.down_price.clone(),
                    source: "gamma",
                },
            ));

    monitor
        .set_market_meta(
            &market.title,
            &market.slug,
            &up_official.price,
            &down_official.price,
            &market.up_token,
            &market.down_token,
        )
        .await;

    if let Ok(crypto) = fetch_btc_crypto_price(client, market.window_start).await {
        monitor
            .update_btc_prices(crypto.open_price, crypto.close_price)
            .await;
        if let Some(close) = settlement_close_price(market.window_start, &crypto) {
            monitor
                .settle_predictions(market.window_start as i64 + 300, close)
                .await;
        }
    }

    match fetch_both_token_books(client, &market.up_token, &market.down_token).await {
        Ok((up_book, down_book)) => {
            let (up_bids, up_asks) = book_levels(&up_book);
            let (down_bids, down_asks) = book_levels(&down_book);
            monitor
                .update_orderbook(
                    up_bids,
                    up_asks,
                    up_book.midpoint.clone(),
                    up_book.best_bid.clone(),
                    up_book.best_ask.clone(),
                )
                .await;
            monitor
                .update_down_orderbook(
                    down_bids,
                    down_asks,
                    down_book.midpoint.clone(),
                    down_book.best_bid.clone(),
                    down_book.best_ask.clone(),
                )
                .await;
        }
        Err(err) => {
            monitor
                .record_info(format!("book error: {err}"))
                .await;
        }
    }
}

pub async fn run() -> Result<()> {
    dotenvy::dotenv().ok();
    crate::net::prepare_clob_network();

    let port: u16 = std::env::var("DASHBOARD_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(8787);

    let client = crate::net::direct_http_client()?;

    let market = resolve_btc_5m(&client).await?;
    info!(slug = %market.slug, title = %market.title, "watching BTC 5m market");

    let monitor = MonitorHandle::new(DashboardSnapshot::new(
        market.up_token.clone(),
        "watch-mode".to_string(),
        "—".to_string(),
        "—".to_string(),
    ));

    push_market_snapshot(&monitor, &market, &client).await;
    monitor.try_settle_pending(&client).await;

    let negrisk_scan = NegRiskScanHandle::new();
    let scan_client = client.clone();
    tokio::spawn(run_background_loop(negrisk_scan.clone(), scan_client));

    tokio::spawn(server::run_dashboard_server(
        port,
        monitor.clone(),
        negrisk_scan,
    ));
    monitor.set_running().await;
    monitor
        .record_info(format!("watching {}", market.slug))
        .await;

    info!(port, polymarket = %format!("https://polymarket.com/event/{}", market.slug), "watch mode running");

    let mut current_slug = market.slug.clone();

    loop {
        let market = match resolve_btc_5m(&client).await {
            Ok(m) => m,
            Err(err) => {
                monitor.record_info(format!("market fetch error: {err}")).await;
                time::sleep(Duration::from_secs(3)).await;
                continue;
            }
        };

        if market.slug != current_slug {
            if let Some(old_start) = window_start_from_slug(&current_slug) {
                maybe_settle_window(&monitor, &client, old_start).await;
            }
            current_slug = market.slug.clone();
            info!(slug = %market.slug, "rotated to new 5m window");
            monitor
                .record_info(format!("new window: {}", market.title))
                .await;
        }

        push_market_snapshot(&monitor, &market, &client).await;
        monitor.try_settle_pending(&client).await;

        time::sleep(Duration::from_secs(2)).await;
    }
}
