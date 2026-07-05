use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::client::WalletCredentials;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredWallet {
    pub private_key: String,
    pub deposit_wallet: String,
    #[serde(default)]
    pub api_key: Option<String>,
    #[serde(default)]
    pub api_secret: Option<String>,
    #[serde(default)]
    pub api_passphrase: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TpSlSettings {
    pub enabled: bool,
    /// 相对买入价止盈幅度（¢），例如 10 表示 +10¢
    pub take_profit_cents: f64,
    /// 相对买入价止损幅度（¢），例如 5 表示 -5¢
    pub stop_loss_cents: f64,
    /// 预测方向现价 > 51¢ 时自动下单（每局一次）
    #[serde(default)]
    pub auto_order_enabled: bool,
    /// 自动下单价格下限（¢，不含等于）
    #[serde(default = "default_auto_order_min_cents")]
    pub auto_order_min_cents: f64,
    /// 自动下单价格上限（¢，不含等于）
    #[serde(default = "default_auto_order_max_cents")]
    pub auto_order_max_cents: f64,
}

fn default_auto_order_min_cents() -> f64 {
    10.0
}

fn default_auto_order_max_cents() -> f64 {
    95.0
}

impl Default for TpSlSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            take_profit_cents: 10.0,
            stop_loss_cents: 5.0,
            auto_order_enabled: false,
            auto_order_min_cents: default_auto_order_min_cents(),
            auto_order_max_cents: default_auto_order_max_cents(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpenPosition {
    pub id: String,
    pub side: String,
    pub token_id: String,
    pub entry_price: String,
    pub size: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct WalletConfigFile {
    #[serde(default)]
    pub wallet: Option<StoredWallet>,
    #[serde(default)]
    pub tpsl: TpSlSettings,
    #[serde(default)]
    pub positions: Vec<OpenPosition>,
}

pub fn config_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join(".run")
        .join("wallet_config.json")
}

pub fn load() -> WalletConfigFile {
    let path = config_path();
    if !path.exists() {
        return WalletConfigFile::default();
    }
    std::fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub fn save(config: &WalletConfigFile) {
    let path = config_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(config) {
        let _ = std::fs::write(path, json);
    }
}

pub fn load_credentials() -> Option<WalletCredentials> {
    let config = load();
    let w = config.wallet?;
    let deposit_wallet = w.deposit_wallet.parse().ok()?;
    Some(WalletCredentials {
        private_key: w.private_key,
        deposit_wallet,
        api_key: w.api_key.filter(|s| !s.trim().is_empty()),
        api_secret: w.api_secret.filter(|s| !s.trim().is_empty()),
        api_passphrase: w.api_passphrase.filter(|s| !s.trim().is_empty()),
    })
}

pub fn persist_wallet(creds: &WalletCredentials) {
    let mut config = load();
    config.wallet = Some(StoredWallet {
        private_key: creds.private_key.clone(),
        deposit_wallet: creds.deposit_wallet.to_string(),
        api_key: creds.api_key.clone(),
        api_secret: creds.api_secret.clone(),
        api_passphrase: creds.api_passphrase.clone(),
    });
    save(&config);
}

pub fn clear_wallet() {
    let mut config = load();
    config.wallet = None;
    config.positions.clear();
    save(&config);
}

pub fn update_tpsl(settings: TpSlSettings) {
    let mut config = load();
    config.tpsl = settings;
    save(&config);
}

pub fn add_position(position: OpenPosition) {
    let mut config = load();
    config.positions.retain(|p| p.id != position.id);
    config.positions.insert(0, position);
    config.positions.truncate(50);
    save(&config);
}

pub fn upsert_buy_position(side: &str, token_id: &str, entry_price: &str, size: &str) {
    let mut config = load();
    if let Some(existing) = config.positions.iter_mut().find(|p| p.token_id == token_id) {
        let old_size: f64 = existing.size.parse().unwrap_or(0.0);
        let add_size: f64 = size.parse().unwrap_or(0.0);
        existing.size = format!("{:.2}", old_size + add_size);
        existing.side = side.to_string();
        save(&config);
        return;
    }
    add_position(OpenPosition {
        id: uuid::Uuid::new_v4().to_string(),
        side: side.to_string(),
        token_id: token_id.to_string(),
        entry_price: entry_price.to_string(),
        size: size.to_string(),
        created_at: chrono::Utc::now().to_rfc3339(),
    });
}

pub fn entry_price_for_token(token_id: &str) -> Option<String> {
    load()
        .positions
        .into_iter()
        .find(|p| p.token_id == token_id)
        .map(|p| p.entry_price)
}

pub fn remove_position(id: &str) {
    let mut config = load();
    config.positions.retain(|p| p.id != id);
    save(&config);
}

pub fn remove_positions_for_token(token_id: &str) {
    let mut config = load();
    config.positions.retain(|p| p.token_id != token_id);
    save(&config);
}

pub fn list_positions() -> Vec<OpenPosition> {
    load().positions
}

pub fn tpsl_settings() -> TpSlSettings {
    load().tpsl
}
