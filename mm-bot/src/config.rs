use std::str::FromStr;
use std::time::Duration;

use anyhow::{Context, Result};
use polymarket_client_sdk_v2::types::{Address, Decimal, U256};
use rust_decimal_macros::dec;

pub const CLOB_HOST: &str = "https://clob.polymarket.com";

#[derive(Debug, Clone)]
pub struct Config {
    pub private_key: String,
    pub deposit_wallet: Address,
    pub token_id: U256,
    pub spread: Decimal,
    pub order_size: Decimal,
    pub quote_interval: Duration,
    pub heartbeat_interval: Duration,
    pub api_key: Option<String>,
    pub api_secret: Option<String>,
    pub api_passphrase: Option<String>,
    pub dashboard_port: u16,
    pub dashboard_enabled: bool,
}

impl Config {
    pub fn from_env() -> Result<Self> {
        dotenvy::dotenv().ok();

        let spread = std::env::var("SPREAD")
            .ok()
            .and_then(|s| Decimal::from_str(&s).ok())
            .unwrap_or(dec!(0.02));

        let order_size = std::env::var("ORDER_SIZE")
            .ok()
            .and_then(|s| Decimal::from_str(&s).ok())
            .unwrap_or(dec!(100));

        let quote_interval_secs: u64 = std::env::var("QUOTE_INTERVAL_SECS")
            .ok()
            .and_then(|s| s.parse().ok())
            .unwrap_or(5);

        let heartbeat_interval_secs: u64 = std::env::var("HEARTBEAT_INTERVAL_SECS")
            .ok()
            .and_then(|s| s.parse().ok())
            .unwrap_or(5);

        let dashboard_port: u16 = std::env::var("DASHBOARD_PORT")
            .ok()
            .and_then(|s| s.parse().ok())
            .unwrap_or(8787);

        let dashboard_enabled = std::env::var("DASHBOARD_ENABLED")
            .ok()
            .map(|v| v != "0" && v.to_lowercase() != "false")
            .unwrap_or(true);

        Ok(Self {
            private_key: std::env::var("POLYMARKET_PRIVATE_KEY")
                .context("POLYMARKET_PRIVATE_KEY is required")?,
            deposit_wallet: std::env::var("DEPOSIT_WALLET_ADDRESS")
                .context("DEPOSIT_WALLET_ADDRESS is required")?
                .parse()
                .context("invalid DEPOSIT_WALLET_ADDRESS")?,
            token_id: std::env::var("TOKEN_ID")
                .context("TOKEN_ID is required")?
                .parse()
                .context("invalid TOKEN_ID")?,
            spread,
            order_size,
            quote_interval: Duration::from_secs(quote_interval_secs),
            heartbeat_interval: Duration::from_secs(heartbeat_interval_secs),
            api_key: std::env::var("POLYMARKET_API_KEY").ok(),
            api_secret: std::env::var("POLYMARKET_API_SECRET").ok(),
            api_passphrase: std::env::var("POLYMARKET_API_PASSPHRASE").ok(),
            dashboard_port,
            dashboard_enabled,
        })
    }

    pub fn ws_address(&self) -> Address {
        self.deposit_wallet
    }
}
