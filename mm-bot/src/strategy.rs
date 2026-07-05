use polymarket_client_sdk_v2::clob::ws::types::response::BookUpdate;
use polymarket_client_sdk_v2::types::Decimal;
use rust_decimal_macros::dec;
use tracing::warn;

#[derive(Debug, Clone, Copy)]
pub struct Quote {
    pub fair: Decimal,
    pub bid: Decimal,
    pub ask: Decimal,
}

/// 简单 mid-price 做市：fair = (best_bid + best_ask) / 2，双边各偏移 half_spread。
pub fn compute_quote(book: &BookUpdate, half_spread: Decimal) -> Option<Quote> {
    let best_bid = book.bids.first()?.price;
    let best_ask = book.asks.first()?.price;

    if best_bid >= best_ask {
        warn!(
            best_bid = %best_bid,
            best_ask = %best_ask,
            "crossed book, skipping quote"
        );
        return None;
    }

    let fair = (best_bid + best_ask) / dec!(2);
    let bid = (fair - half_spread).max(dec!(0.01));
    let ask = (fair + half_spread).min(dec!(0.99));

    if bid >= ask {
        warn!(bid = %bid, ask = %ask, "invalid quote after clamping");
        return None;
    }

    Some(Quote { fair, bid, ask })
}
