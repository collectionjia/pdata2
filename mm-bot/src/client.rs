use std::str::FromStr as _;

use anyhow::{Context, Result};
use polymarket_client_sdk_v2::auth::state::Authenticated;
use polymarket_client_sdk_v2::auth::{Credentials, ExposeSecret, LocalSigner, Normal, Signer as _};
use polymarket_client_sdk_v2::clob::types::request::{
    BalanceAllowanceRequest, OrderBookSummaryRequest, OrdersRequest,
};
use polymarket_client_sdk_v2::clob::types::{Amount, AssetType, OrderType, Side, SignatureType};
use polymarket_client_sdk_v2::clob::{Client};
use polymarket_client_sdk_v2::types::{Address, Decimal, U256};
use polymarket_client_sdk_v2::{POLYGON, PRIVATE_KEY_VAR};
use rust_decimal::RoundingStrategy;
use rust_decimal_macros::dec;
use tracing::{info, warn};
use uuid::Uuid;

use crate::config::{Config as AppConfig, CLOB_HOST};
use crate::net::ClobNetworkGuard;
use crate::strategy::Quote;

/// CLOB 限价卖单最小张数；低于此值需走市价单。
pub const MIN_LIMIT_SELL_SIZE: Decimal = dec!(5);

fn is_min_limit_size_error(err: &anyhow::Error) -> bool {
    let msg = format!("{err:#}").to_lowercase();
    msg.contains("minimum") || msg.contains("lower than the minimum")
}

#[derive(Debug, Clone)]
pub struct WalletCredentials {
    pub private_key: String,
    pub deposit_wallet: Address,
    pub api_key: Option<String>,
    pub api_secret: Option<String>,
    pub api_passphrase: Option<String>,
}

/// 封装 authenticated CLOB client，避免在外部模块引用未导出的状态类型。
pub struct ClobSession {
    client: Client<Authenticated<Normal>>,
    private_key: String,
    deposit_wallet: Address,
}

#[derive(Debug, Clone)]
pub struct DerivedApiCredentials {
    pub api_key: String,
    pub api_secret: String,
    pub api_passphrase: String,
    pub signer_address: String,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct WalletOrderView {
    pub id: String,
    pub side: String,
    pub outcome: String,
    pub price: String,
    pub size: String,
    pub size_matched: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub market_price: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct WalletPositionView {
    pub side: String,
    pub outcome: String,
    pub token_id: String,
    pub size: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub entry_price: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub market_price: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bid_price: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value_usd: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct WalletAccountSnapshot {
    pub balance: String,
    pub orders: Vec<WalletOrderView>,
    pub positions: Vec<WalletPositionView>,
}

fn micro_to_human(raw: Decimal, dp: u32) -> Decimal {
    (raw / dec!(1_000_000)).round_dp_with_strategy(dp, RoundingStrategy::MidpointNearestEven)
}

impl ClobSession {
    pub async fn connect(app: &AppConfig) -> Result<Self> {
        Self::connect_wallet(&WalletCredentials {
            private_key: app.private_key.clone(),
            deposit_wallet: app.deposit_wallet,
            api_key: app.api_key.clone(),
            api_secret: app.api_secret.clone(),
            api_passphrase: app.api_passphrase.clone(),
        })
        .await
    }

    pub async fn connect_wallet(creds: &WalletCredentials) -> Result<Self> {
        let _net = ClobNetworkGuard::new();
        let private_key = creds.private_key.trim().to_string();
        if private_key.is_empty() {
            anyhow::bail!("私钥不能为空");
        }

        std::env::set_var(PRIVATE_KEY_VAR, &private_key);
        let signer = LocalSigner::from_str(&private_key)?.with_chain_id(Some(POLYGON));

        let config = crate::net::clob_config();

        let mut auth = Client::new(CLOB_HOST, config)?.authentication_builder(&signer);

        // Polymarket 网页钱包：EOA 私钥签名 + proxy 地址持有资金。
        // Proxy 订单 signer=EOA（与 API Key 一致）；Poly1271 会把 signer 设为 funder 导致 400。
        if creds.deposit_wallet != signer.address() {
            auth = auth
                .funder(creds.deposit_wallet)
                .signature_type(SignatureType::Proxy);
        }

        if let (Some(key), Some(secret), Some(passphrase)) = (
            creds.api_key.as_deref(),
            creds.api_secret.as_deref(),
            creds.api_passphrase.as_deref(),
        ) {
            let api_key = Uuid::parse_str(key).context("invalid API key UUID")?;
            auth = auth.credentials(Credentials::new(
                api_key,
                secret.to_owned(),
                passphrase.to_owned(),
            ));
        }

        let client = auth.authenticate().await?;
        Ok(Self {
            client,
            private_key,
            deposit_wallet: creds.deposit_wallet,
        })
    }

    pub fn deposit_wallet(&self) -> Address {
        self.deposit_wallet
    }

    pub async fn signer_address(&self) -> Result<Address> {
        std::env::set_var(PRIVATE_KEY_VAR, &self.private_key);
        let signer = LocalSigner::from_str(&self.private_key)?.with_chain_id(Some(POLYGON));
        Ok(signer.address())
    }

    pub async fn post_two_sided(
        &self,
        token_id: U256,
        quote: Quote,
        size: Decimal,
    ) -> Result<()> {
        std::env::set_var(PRIVATE_KEY_VAR, &self.private_key);
        let signer = LocalSigner::from_str(&self.private_key)?.with_chain_id(Some(POLYGON));

        let bid = self
            .client
            .limit_order()
            .token_id(token_id)
            .price(quote.bid)
            .size(size)
            .side(Side::Buy)
            .build()
            .await?;
        let signed_bid = self.client.sign(&signer, bid).await?;
        let bid_resp = self.client.post_order(signed_bid).await?;
        info!(
            side = "buy",
            price = %quote.bid,
            order_id = %bid_resp.order_id,
            success = bid_resp.success,
            "posted bid"
        );

        let ask = self
            .client
            .limit_order()
            .token_id(token_id)
            .price(quote.ask)
            .size(size)
            .side(Side::Sell)
            .build()
            .await?;
        let signed_ask = self.client.sign(&signer, ask).await?;
        let ask_resp = self.client.post_order(signed_ask).await?;
        info!(
            side = "sell",
            price = %quote.ask,
            order_id = %ask_resp.order_id,
            success = ask_resp.success,
            "posted ask"
        );

        Ok(())
    }

    pub async fn post_buy(
        &self,
        token_id: U256,
        price: Decimal,
        size: Decimal,
    ) -> Result<String> {
        std::env::set_var(PRIVATE_KEY_VAR, &self.private_key);
        let signer = LocalSigner::from_str(&self.private_key)?.with_chain_id(Some(POLYGON));

        let order = self
            .client
            .limit_order()
            .token_id(token_id)
            .price(price)
            .size(size)
            .side(Side::Buy)
            .build()
            .await?;
        let signed = self.client.sign(&signer, order).await?;
        let resp = self.client.post_order(signed).await?;
        info!(
            side = "buy",
            price = %price,
            size = %size,
            order_id = %resp.order_id,
            success = resp.success,
            "manual buy order"
        );
        if !resp.success {
            anyhow::bail!("下单被拒绝");
        }
        Ok(resp.order_id.to_string())
    }

    pub async fn post_sell(
        &self,
        token_id: U256,
        price: Decimal,
        size: Decimal,
    ) -> Result<String> {
        std::env::set_var(PRIVATE_KEY_VAR, &self.private_key);
        let signer = LocalSigner::from_str(&self.private_key)?.with_chain_id(Some(POLYGON));

        let order = self
            .client
            .limit_order()
            .token_id(token_id)
            .price(price)
            .size(size)
            .side(Side::Sell)
            .build()
            .await?;
        let signed = self.client.sign(&signer, order).await?;
        let resp = self.client.post_order(signed).await?;
        info!(
            side = "sell",
            price = %price,
            size = %size,
            order_id = %resp.order_id,
            success = resp.success,
            "manual sell order"
        );
        if !resp.success {
            anyhow::bail!("卖单被拒绝");
        }
        Ok(resp.order_id.to_string())
    }

    /// 市价卖出（FAK），用于小仓位或限价单因最小张数被拒时。
    pub async fn post_sell_market(
        &self,
        token_id: U256,
        price: Decimal,
        size: Decimal,
    ) -> Result<String> {
        std::env::set_var(PRIVATE_KEY_VAR, &self.private_key);
        let signer = LocalSigner::from_str(&self.private_key)?.with_chain_id(Some(POLYGON));

        let amount = Amount::shares(size).context("invalid sell size")?;
        let order = self
            .client
            .market_order()
            .token_id(token_id)
            .side(Side::Sell)
            .amount(amount)
            .price(price)
            .order_type(OrderType::FAK)
            .build()
            .await?;
        let signed = self.client.sign(&signer, order).await?;
        let resp = self.client.post_order(signed).await?;
        info!(
            side = "sell",
            kind = "market",
            price = %price,
            size = %size,
            order_id = %resp.order_id,
            success = resp.success,
            "market sell order"
        );
        if !resp.success {
            anyhow::bail!("市价卖单被拒绝");
        }
        Ok(resp.order_id.to_string())
    }

    /// 先尝试限价卖（买一价），若数量不足最小限价或失败则按现价市价卖出。
    pub async fn post_sell_smart(
        &self,
        token_id: U256,
        bid_price: Decimal,
        market_price: Decimal,
        size: Decimal,
    ) -> Result<(String, &'static str)> {
        if size >= MIN_LIMIT_SELL_SIZE {
            match self.post_sell(token_id, bid_price, size).await {
                Ok(order_id) => return Ok((order_id, "limit")),
                Err(err) if is_min_limit_size_error(&err) => {
                    warn!(%err, "limit sell below minimum, falling back to market sell");
                }
                Err(err) => return Err(err),
            }
        }

        let order_id = self
            .post_sell_market(token_id, market_price, size)
            .await
            .context("市价卖出失败")?;
        Ok((order_id, "market"))
    }

    pub async fn cancel_all(&self) -> Result<()> {
        match self.client.cancel_all_orders().await {
            Ok(resp) => info!(?resp, "cancelled all open orders"),
            Err(err) => warn!(%err, "cancel_all_orders failed"),
        }
        Ok(())
    }

    pub async fn fetch_account_snapshot(
        &self,
        up_token_id: Option<&str>,
        down_token_id: Option<&str>,
        extra_tokens: &[(String, String)],
    ) -> Result<WalletAccountSnapshot> {
        let balance_resp = self
            .client
            .balance_allowance(
                BalanceAllowanceRequest::builder()
                    .asset_type(AssetType::Collateral)
                    .build(),
            )
            .await?;

        // Polymarket returns collateral in micro-units (6 decimals): divide by 1e6 for USD.
        let balance_usd = micro_to_human(balance_resp.balance, 2);

        let orders_page = self
            .client
            .orders(&OrdersRequest::default(), None)
            .await?;

        let orders = orders_page
            .data
            .into_iter()
            .map(|o| {
                let side = match o.side {
                    Side::Buy => "Buy",
                    Side::Sell => "Sell",
                    _ => "Unknown",
                };
                WalletOrderView {
                    id: o.id,
                    side: side.to_string(),
                    outcome: o.outcome,
                    price: o.price.to_string(),
                    size: o.original_size.to_string(),
                    size_matched: o.size_matched.to_string(),
                    status: format!("{:?}", o.status),
                    market_price: None,
                }
            })
            .collect();

        let mut positions = Vec::new();
        let mut seen = std::collections::HashSet::new();
        let mut token_checks: Vec<(&str, &str)> = Vec::new();
        if let Some(up) = up_token_id {
            token_checks.push((up, "Up"));
        }
        if let Some(down) = down_token_id {
            token_checks.push((down, "Down"));
        }
        for (token_id, side) in extra_tokens {
            token_checks.push((token_id.as_str(), side.as_str()));
        }

        for (token_id, side) in token_checks {
            if !seen.insert(token_id.to_string()) {
                continue;
            }
            if let Some(pos) = self.fetch_token_position(token_id, side).await? {
                positions.push(pos);
            }
        }

        Ok(WalletAccountSnapshot {
            balance: balance_usd.normalize().to_string(),
            orders,
            positions,
        })
    }

    async fn fetch_token_position(
        &self,
        token_id: &str,
        side: &str,
    ) -> Result<Option<WalletPositionView>> {
        let token = token_id
            .parse::<U256>()
            .with_context(|| format!("invalid token_id: {token_id}"))?;
        let balance_resp = self
            .client
            .balance_allowance(
                BalanceAllowanceRequest::builder()
                    .asset_type(AssetType::Conditional)
                    .token_id(token)
                    .build(),
            )
            .await?;

        let shares = micro_to_human(balance_resp.balance, 2);
        if shares <= Decimal::ZERO {
            return Ok(None);
        }

        Ok(Some(WalletPositionView {
            side: side.to_string(),
            outcome: side.to_string(),
            token_id: token_id.to_string(),
            size: shares.normalize().to_string(),
            entry_price: None,
            market_price: None,
            bid_price: None,
            value_usd: None,
        }))
    }

    pub async fn conditional_balance_shares(&self, token_id: &str) -> Result<Decimal> {
        let token = token_id
            .parse::<U256>()
            .with_context(|| format!("invalid token_id: {token_id}"))?;
        let balance_resp = self
            .client
            .balance_allowance(
                BalanceAllowanceRequest::builder()
                    .asset_type(AssetType::Conditional)
                    .token_id(token)
                    .build(),
            )
            .await?;
        Ok(micro_to_human(balance_resp.balance, 2))
    }

    pub async fn token_book_prices(&self, token_id: &str) -> Result<(Option<String>, Option<String>)> {
        let token = token_id
            .parse::<U256>()
            .with_context(|| format!("invalid token_id: {token_id}"))?;
        let book = self
            .client
            .order_book(
                &OrderBookSummaryRequest::builder()
                    .token_id(token)
                    .build(),
            )
            .await?;
        let bid = book
            .bids
            .first()
            .map(|l| l.price.normalize().to_string());
        let ask = book
            .asks
            .first()
            .map(|l| l.price.normalize().to_string());
        Ok((bid, ask))
    }
}

pub async fn derive_api_credentials(private_key: &str) -> Result<DerivedApiCredentials> {
    let _net = ClobNetworkGuard::new();
    let private_key = private_key.trim().to_string();
    if private_key.is_empty() {
        anyhow::bail!("私钥不能为空");
    }

    std::env::set_var(PRIVATE_KEY_VAR, &private_key);
    let signer = LocalSigner::from_str(&private_key)?.with_chain_id(Some(POLYGON));
    let config = crate::net::clob_config();

    let client = Client::new(CLOB_HOST, config).context("create CLOB client")?;
    let creds = client
        .create_or_derive_api_key(&signer, None)
        .await
        .context("create or derive API key")?;

    Ok(DerivedApiCredentials {
        api_key: creds.key().to_string(),
        api_secret: creds.secret().expose_secret().to_string(),
        api_passphrase: creds.passphrase().expose_secret().to_string(),
        signer_address: format!("{}", signer.address()),
    })
}
