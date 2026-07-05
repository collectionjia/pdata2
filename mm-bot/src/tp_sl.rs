use std::str::FromStr;
use std::sync::Arc;
use std::time::Duration;

use polymarket_client_sdk_v2::types::{Decimal, U256};
use rust_decimal::RoundingStrategy;
use tokio::sync::RwLock;
use tracing::{info, warn};

use crate::client::ClobSession;
use crate::monitor::MonitorHandle;
use crate::wallet_store::{self, OpenPosition, TpSlSettings};

fn round_lot_size(size: Decimal) -> Decimal {
    size.round_dp_with_strategy(2, RoundingStrategy::ToZero)
}

fn exit_bid_for_side(
    side: &str,
    snap: &crate::monitor::DashboardSnapshot,
) -> Option<String> {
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

fn exit_market_price_for_side(
    side: &str,
    snap: &crate::monitor::DashboardSnapshot,
) -> Option<String> {
    match side.to_lowercase().as_str() {
        "up" => snap.up_price.clone(),
        "down" => snap.down_price.clone(),
        _ => None,
    }
}

async fn try_exit_position(
    session: &ClobSession,
    monitor: &MonitorHandle,
    pos: &OpenPosition,
    bid: Decimal,
    market_price: Decimal,
    reason: &str,
) -> bool {
    let token_id = match pos.token_id.parse::<U256>() {
        Ok(v) => v,
        Err(err) => {
            warn!(%err, id = %pos.id, "invalid position token_id");
            wallet_store::remove_position(&pos.id);
            return false;
        }
    };
    let size = match Decimal::from_str(&pos.size) {
        Ok(v) if v > Decimal::ZERO => round_lot_size(v),
        _ => {
            wallet_store::remove_position(&pos.id);
            return false;
        }
    };

    match session
        .post_sell_smart(token_id, bid, market_price, size)
        .await
    {
        Ok((order_id, kind)) => {
            let price_used = if kind == "market" {
                market_price
            } else {
                bid
            };
            let msg = format!(
                "{reason} 卖出 {} @ {price_used} × {size} ({kind}, order {order_id})",
                pos.side
            );
            monitor
                .record_order("Sell", &price_used.to_string(), &order_id, &pos.side)
                .await;
            monitor.record_info(msg).await;
            wallet_store::remove_position(&pos.id);
            true
        }
        Err(err) => {
            warn!(%err, id = %pos.id, "tp/sl sell failed");
            false
        }
    }
}

fn should_exit(entry: Decimal, bid: Decimal, settings: &TpSlSettings) -> Option<&'static str> {
    if !settings.enabled {
        return None;
    }
    let tp = Decimal::try_from(settings.take_profit_cents / 100.0).ok()?;
    let sl = Decimal::try_from(settings.stop_loss_cents / 100.0).ok()?;
    if bid >= entry + tp {
        Some("止盈")
    } else if bid <= entry - sl {
        Some("止损")
    } else {
        None
    }
}

pub fn spawn_tp_sl_monitor(
    wallet: Arc<RwLock<Option<ClobSession>>>,
    monitor: MonitorHandle,
) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(2));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tick.tick().await;
            let settings = wallet_store::tpsl_settings();
            if !settings.enabled {
                continue;
            }
            let positions = wallet_store::list_positions();
            if positions.is_empty() {
                continue;
            }
            let snap = monitor.snapshot().await;
            for pos in positions {
                let Some(bid_raw) = exit_bid_for_side(&pos.side, &snap) else {
                    continue;
                };
                let Ok(bid) = Decimal::from_str(&bid_raw) else {
                    continue;
                };
                let market_price = exit_market_price_for_side(&pos.side, &snap)
                    .as_deref()
                    .and_then(|p| Decimal::from_str(p).ok())
                    .filter(|p| *p > Decimal::ZERO)
                    .unwrap_or(bid);
                let Ok(entry) = Decimal::from_str(&pos.entry_price) else {
                    wallet_store::remove_position(&pos.id);
                    continue;
                };
                let Some(reason) = should_exit(entry, bid, &settings) else {
                    continue;
                };

                let guard = wallet.read().await;
                let Some(session) = guard.as_ref() else {
                    break;
                };
                if try_exit_position(session, &monitor, &pos, bid, market_price, reason).await {
                    info!(side = %pos.side, %reason, "tp/sl exit filled");
                }
            }
        }
    });
}
