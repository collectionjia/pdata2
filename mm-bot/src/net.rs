//! 网络：Gamma 等读接口直连；CLOB 鉴权亦直连（不使用系统代理）。

const PROXY_ENV_KEYS: &[&str] = &[
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "http_proxy",
    "https_proxy",
    "all_proxy",
    "NO_PROXY",
    "no_proxy",
];

/// 移除全部代理相关环境变量（mm-bot 进程内直连境外 API）。
pub fn strip_all_proxy_env() {
    for key in PROXY_ENV_KEYS {
        std::env::remove_var(key);
    }
}

pub fn prepare_clob_network() {
    strip_all_proxy_env();
}

pub fn clear_proxy_env() {
    prepare_clob_network();
}

pub fn direct_http_client() -> anyhow::Result<reqwest::Client> {
    strip_all_proxy_env();
    Ok(reqwest::Client::builder()
        .no_proxy()
        .user_agent("polymarket-mm-bot/0.1")
        .build()?)
}

pub fn clob_config() -> polymarket_client_sdk_v2::clob::Config {
    use std::time::Duration;
    polymarket_client_sdk_v2::clob::Config::builder()
        .use_server_time(false)
        .heartbeat_interval(Duration::from_secs(5))
        .build()
}

/// 鉴权前确保无代理（SDK 内部 reqwest 会读环境变量）。
pub struct ClobNetworkGuard;

impl ClobNetworkGuard {
    pub fn new() -> Self {
        strip_all_proxy_env();
        Self
    }
}

impl Drop for ClobNetworkGuard {
    fn drop(&mut self) {
        strip_all_proxy_env();
    }
}

pub type NoProxyGuard = ClobNetworkGuard;

pub fn is_clob_connect_error(err: &anyhow::Error) -> bool {
    let msg = format!("{err:#}").to_lowercase();
    msg.contains("tls handshake")
        || msg.contains("clob.polymarket.com")
        || msg.contains("connect")
        || msg.contains("proxy")
        || msg.contains("dns")
        || msg.contains("timed out")
}

pub fn clob_connect_hint() -> String {
    [
        "无法连接 Polymarket CLOB（clob.polymarket.com）。",
        "mm-bot 已配置为直连、不使用系统代理。",
        "请确认本机可访问：https://clob.polymarket.com/time",
        "若刚更新代码，请重启 mm-bot 后再试。",
    ]
    .join("\n")
}

pub fn is_proxy_tls_error(err: &anyhow::Error) -> bool {
    is_clob_connect_error(err)
}

pub fn proxy_hint() -> &'static str {
    "请确认本机可直连 clob.polymarket.com 并重启 mm-bot。"
}
