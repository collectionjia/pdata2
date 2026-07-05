use std::sync::Arc;

use anyhow::Result;
use futures::StreamExt as _;
use polymarket_client_sdk_v2::auth::Credentials;
use polymarket_client_sdk_v2::clob::types::Side;
use polymarket_client_sdk_v2::clob::ws::types::response::BookUpdate;
use polymarket_client_sdk_v2::clob::ws::{Client as WsClient, WsMessage};
use polymarket_client_sdk_v2::types::{Address, Decimal, U256};
use tokio::sync::{mpsc, watch};
use tracing::{error, info, warn};
use uuid::Uuid;

use crate::config::Config;
use crate::monitor::{BookLevel, MonitorHandle};
use crate::strategy::{compute_quote, Quote};

#[derive(Debug, Clone)]
pub enum MarketEvent {
    Quote(Quote),
    InventoryDelta(Decimal),
}

fn book_levels(book: &BookUpdate, depth: usize) -> (Vec<BookLevel>, Vec<BookLevel>) {
    let bids = book
        .bids
        .iter()
        .take(depth)
        .map(|l| BookLevel {
            price: l.price.to_string(),
            size: l.size.to_string(),
        })
        .collect();
    let asks = book
        .asks
        .iter()
        .take(depth)
        .map(|l| BookLevel {
            price: l.price.to_string(),
            size: l.size.to_string(),
        })
        .collect();
    (bids, asks)
}

pub async fn run_orderbook_stream(
    token_id: U256,
    half_spread: Decimal,
    tx: mpsc::Sender<MarketEvent>,
    monitor: MonitorHandle,
    mut shutdown: watch::Receiver<bool>,
) -> Result<()> {
    let ws = WsClient::default();
    let stream = ws.subscribe_orderbook(vec![token_id])?;
    let mut stream = Box::pin(stream);

    info!(%token_id, "subscribed to orderbook");

    loop {
        tokio::select! {
            _ = shutdown.changed() => {
                if *shutdown.borrow() {
                    info!("orderbook stream shutting down");
                    break;
                }
            }
            maybe_book = stream.next() => {
                match maybe_book {
                    Some(Ok(book)) => {
                        let quote = compute_quote(&book, half_spread);
                        let (bids, asks) = book_levels(&book, 8);
                        monitor
                            .update_orderbook(
                                bids,
                                asks,
                                quote.map(|q| q.fair.to_string()),
                                quote.map(|q| q.bid.to_string()),
                                quote.map(|q| q.ask.to_string()),
                            )
                            .await;

                        if let Some(q) = quote {
                            if tx.send(MarketEvent::Quote(q)).await.is_err() {
                                warn!("quote receiver dropped");
                                break;
                            }
                        }
                    }
                    Some(Err(err)) => error!(%err, "orderbook stream error"),
                    None => {
                        warn!("orderbook stream ended");
                        break;
                    }
                }
            }
        }
    }

    Ok(())
}

pub async fn run_user_events(
    config: &Config,
    tx: mpsc::Sender<MarketEvent>,
    monitor: MonitorHandle,
    mut shutdown: watch::Receiver<bool>,
) -> Result<()> {
    let (api_key, api_secret, api_passphrase) = match (
        config.api_key.as_deref(),
        config.api_secret.as_deref(),
        config.api_passphrase.as_deref(),
    ) {
        (Some(k), Some(s), Some(p)) => (k, s, p),
        _ => {
            warn!("POLYMARKET_API_* not set — user trade events disabled");
            monitor
                .record_info("用户成交 WS 未启用 — 请配置 POLYMARKET_API_*")
                .await;
            shutdown.changed().await.ok();
            return Ok(());
        }
    };

    let credentials = Credentials::new(
        Uuid::parse_str(api_key)?,
        api_secret.to_owned(),
        api_passphrase.to_owned(),
    );
    let address: Address = config.ws_address();
    let ws = WsClient::default().authenticate(credentials, address)?;
    let mut stream = std::pin::pin!(ws.subscribe_user_events(Vec::new())?);

    info!(%address, "subscribed to user events");

    loop {
        tokio::select! {
            _ = shutdown.changed() => {
                if *shutdown.borrow() {
                    info!("user event stream shutting down");
                    break;
                }
            }
            maybe_event = stream.next() => {
                match maybe_event {
                    Some(Ok(WsMessage::Trade(trade))) => {
                        info!(
                            trade_id = %trade.id,
                            side = ?trade.side,
                            price = %trade.price,
                            size = %trade.size,
                            "fill received"
                        );
                        monitor
                            .record_fill(
                                &format!("{:?}", trade.side),
                                &trade.price.to_string(),
                                &trade.size.to_string(),
                                &trade.id,
                            )
                            .await;

                        let delta = match trade.side {
                            Side::Buy => trade.size,
                            Side::Sell => -trade.size,
                            _ => Decimal::ZERO,
                        };
                        let _ = tx.send(MarketEvent::InventoryDelta(delta)).await;
                    }
                    Some(Ok(WsMessage::Order(order))) => {
                        info!(
                            order_id = %order.id,
                            msg_type = ?order.msg_type,
                            side = ?order.side,
                            price = %order.price,
                            "order update"
                        );
                        monitor
                            .record_order(
                                &format!("{:?}", order.side),
                                &order.price.to_string(),
                                &order.id,
                                &format!("{:?}", order.msg_type),
                            )
                            .await;
                    }
                    Some(Ok(_)) => {}
                    Some(Err(err)) => {
                        error!(%err, "user event stream error");
                        break;
                    }
                    None => {
                        warn!("user event stream ended");
                        break;
                    }
                }
            }
        }
    }

    Ok(())
}

pub type SharedInventory = Arc<tokio::sync::RwLock<Decimal>>;

pub fn new_inventory() -> SharedInventory {
    Arc::new(tokio::sync::RwLock::new(Decimal::ZERO))
}
