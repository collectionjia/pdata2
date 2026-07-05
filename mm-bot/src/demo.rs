use std::time::Duration;

use anyhow::Result;
use rust_decimal_macros::dec;
use tokio::time;
use tracing::info;

use crate::monitor::{BookLevel, MonitorHandle, DashboardSnapshot};
use crate::negrisk_scan::NegRiskScanHandle;
use crate::server;

pub async fn run() -> Result<()> {
    dotenvy::dotenv().ok();

    let port: u16 = std::env::var("DASHBOARD_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(8787);

    let monitor = MonitorHandle::new(DashboardSnapshot::new(
        "92703761682322480664976766247614127878023988651992837287050266308961660624165",
        "0x1234567890123456789012345678901234567890",
        "0.02",
        "100",
    ));

    tokio::spawn(server::run_dashboard_server(
        port,
        monitor.clone(),
        NegRiskScanHandle::new(),
    ));
    monitor.set_running().await;
    monitor.record_info("演示模式 — 模拟数据").await;

    info!(port, "demo mode running — open dashboard at http://localhost:{port}");

    let mut tick: f64 = 0.0;
    let mut inv = dec!(0);
    let mut n = 0u64;
    loop {
        time::sleep(Duration::from_secs(2)).await;
        tick += 0.05;
        n += 1;
        let mid = 0.48 + (tick.sin() * 0.03);
        let half = 0.01_f64;
        let bid = mid - half;
        let ask = mid + half;

        let bids: Vec<BookLevel> = (0..8)
            .map(|i| BookLevel {
                price: format!("{:.4}", bid - i as f64 * 0.005),
                size: format!("{:.0}", 120.0 + i as f64 * 15.0),
            })
            .collect();
        let asks: Vec<BookLevel> = (0..8)
            .map(|i| BookLevel {
                price: format!("{:.4}", ask + i as f64 * 0.005),
                size: format!("{:.0}", 110.0 + i as f64 * 12.0),
            })
            .collect();

        monitor
            .update_orderbook(
                bids,
                asks,
                Some(format!("{mid:.4}")),
                Some(format!("{bid:.4}")),
                Some(format!("{ask:.4}")),
            )
            .await;

        if n % 3 == 0 {
            inv += dec!(1);
            monitor.update_inventory(&inv.to_string()).await;
            monitor
                .record_fill("买入", &format!("{bid:.4}"), "10", "demo-fill")
                .await;
        }

        monitor
            .record_requote(
                &format!("{mid:.4}"),
                &format!("{bid:.4}"),
                &format!("{ask:.4}"),
                &inv.to_string(),
            )
            .await;
    }
}
