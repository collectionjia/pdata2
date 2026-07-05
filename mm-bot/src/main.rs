mod client;
mod config;
mod demo;
mod market;
mod monitor;
mod net;
mod prediction_store;
mod server;
mod strategy;
mod market_watch;
mod negrisk_scan;
mod tp_sl;
mod wallet_store;
mod ws;

use std::sync::Arc;
use std::time::Duration;

use anyhow::Result;
use rust_decimal_macros::dec;
use tokio::sync::{mpsc, watch};
use tracing::{error, info, warn};
use tracing_subscriber::EnvFilter;

use crate::client::ClobSession;
use crate::config::Config;
use crate::monitor::{DashboardSnapshot, MonitorHandle};
use crate::strategy::Quote;
use crate::ws::{new_inventory, MarketEvent, run_orderbook_stream, run_user_events, SharedInventory};

#[tokio::main]
async fn main() -> Result<()> {
    net::prepare_clob_network();

    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| {
                EnvFilter::new("info,hyper_util=off,hyper=off,reqwest=off,h2=off,rustls=off")
            }),
        )
        .init();

    if std::env::var("WATCH_MODE").ok().as_deref() == Some("1") {
        return market_watch::run().await;
    }

    if std::env::var("DEMO_MODE").ok().as_deref() == Some("1") {
        return demo::run().await;
    }

    let app = Config::from_env()?;
    let half_spread = app.spread / dec!(2);
    let token_id = app.token_id;
    let order_size = app.order_size;
    let quote_interval = app.quote_interval;
    let heartbeat_interval = app.heartbeat_interval;

    let monitor = MonitorHandle::new(DashboardSnapshot::new(
        token_id.to_string(),
        app.deposit_wallet.to_string(),
        app.spread.to_string(),
        app.order_size.to_string(),
    ));

    info!(
        deposit_wallet = %app.deposit_wallet,
        %token_id,
        spread = %app.spread,
        order_size = %order_size,
        "starting polymarket mm bot"
    );

    if app.dashboard_enabled {
        let dashboard_monitor = monitor.clone();
        let port = app.dashboard_port;
        let negrisk_scan = crate::negrisk_scan::NegRiskScanHandle::new();
        tokio::spawn(async move {
            if let Err(err) =
                server::run_dashboard_server(port, dashboard_monitor, negrisk_scan).await
            {
                error!(%err, "dashboard server failed");
            }
        });
        info!(port = app.dashboard_port, "dashboard enabled");
    }

    let session = ClobSession::connect(&app).await?;
    monitor.set_running().await;
    monitor.record_info("已连接 CLOB").await;

    let inventory: SharedInventory = new_inventory();

    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    let (event_tx, mut event_rx) = mpsc::channel::<MarketEvent>(64);

    let ob_shutdown = shutdown_rx.clone();
    let ob_tx = event_tx.clone();
    let ob_monitor = monitor.clone();
    let ob_handle = tokio::spawn(async move {
        if let Err(err) =
            run_orderbook_stream(token_id, half_spread, ob_tx, ob_monitor, ob_shutdown).await
        {
            error!(%err, "orderbook task failed");
        }
    });

    let user_shutdown = shutdown_rx.clone();
    let user_tx = event_tx;
    let user_monitor = monitor.clone();
    let user_app = app.clone();
    let user_handle = tokio::spawn(async move {
        if let Err(err) = run_user_events(&user_app, user_tx, user_monitor, user_shutdown).await {
            error!(%err, "user events task failed");
        }
    });

    info!(
        interval_secs = heartbeat_interval.as_secs(),
        "heartbeat enabled via clob client config"
    );

    let mut last_quote: Option<Quote> = None;
    let mut quote_tick = tokio::time::interval(quote_interval);
    quote_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    loop {
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {
                info!("shutdown signal received");
                break;
            }
            maybe_event = event_rx.recv() => {
                match maybe_event {
                    Some(MarketEvent::Quote(q)) => {
                        last_quote = Some(q);
                    }
                    Some(MarketEvent::InventoryDelta(delta)) => {
                        let mut inv = inventory.write().await;
                        *inv += delta;
                        monitor
                            .update_inventory(&inv.to_string())
                            .await;
                        info!(inventory = %*inv, "inventory updated");
                    }
                    None => {
                        warn!("event channel closed");
                        break;
                    }
                }
            }
            _ = quote_tick.tick() => {
                if let Some(quote) = last_quote {
                    if let Err(err) = rebalance_and_quote(
                        &session,
                        &monitor,
                        token_id,
                        quote,
                        order_size,
                        Arc::clone(&inventory),
                    ).await {
                        error!(%err, "quote cycle failed");
                    }
                }
            }
        }
    }

    monitor.set_stopping().await;
    let _ = shutdown_tx.send(true);
    session.cancel_all().await?;

    let _ = tokio::time::timeout(Duration::from_secs(5), async {
        let _ = ob_handle.await;
        let _ = user_handle.await;
    })
    .await;

    info!("bot stopped");
    Ok(())
}

async fn rebalance_and_quote(
    session: &ClobSession,
    monitor: &MonitorHandle,
    token_id: polymarket_client_sdk_v2::types::U256,
    quote: Quote,
    size: polymarket_client_sdk_v2::types::Decimal,
    inventory: SharedInventory,
) -> Result<()> {
    let inv = *inventory.read().await;
    info!(
        fair = %quote.fair,
        bid = %quote.bid,
        ask = %quote.ask,
        inventory = %inv,
        "requoting"
    );

    session.cancel_all().await?;
    session.post_two_sided(token_id, quote, size).await?;
    monitor
        .record_requote(
            &quote.fair.to_string(),
            &quote.bid.to_string(),
            &quote.ask.to_string(),
            &inv.to_string(),
        )
        .await;
    Ok(())
}
