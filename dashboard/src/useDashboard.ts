import { useEffect, useState } from "react";
import type { DashboardSnapshot } from "./types";

const empty: DashboardSnapshot = {
  status: "connecting",
  started_at: "",
  market_title: null,
  market_slug: null,
  up_price: null,
  down_price: null,
  token_id: "",
  down_token_id: null,
  deposit_wallet: "",
  spread: "",
  order_size: "",
  inventory: "0",
  fair: null,
  bid: null,
  ask: null,
  best_bid: null,
  best_ask: null,
  mid: null,
  bids: [],
  asks: [],
  down_best_bid: null,
  down_best_ask: null,
  down_mid: null,
  down_bids: [],
  down_asks: [],
  quote_count: 0,
  fill_count: 0,
  last_quote_at: null,
  last_event_at: null,
  window_end_at: null,
  btc_open_price: null,
  btc_current_price: null,
  events: [],
  prediction_history: [],
};

function wsUrl() {
  const env = import.meta.env.VITE_WS_URL as string | undefined;
  if (env) return env;
  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${window.location.host}/ws`;
}

export function useDashboard() {
  const [data, setData] = useState<DashboardSnapshot>(empty);
  const [connected, setConnected] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let retryTimer: number | undefined;
    let alive = true;

    const connect = () => {
      ws = new WebSocket(wsUrl());

      ws.onopen = () => {
        if (!alive) return;
        setConnected(true);
        setApiError(null);
      };

      ws.onmessage = (evt) => {
        try {
          const snap = JSON.parse(evt.data) as DashboardSnapshot;
          setData(snap);
        } catch {
          /* ignore malformed */
        }
      };

      ws.onclose = () => {
        if (!alive) return;
        setConnected(false);
        retryTimer = window.setTimeout(connect, 2000);
      };

      ws.onerror = () => ws?.close();
    };

    fetch("/api/state")
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((snap: DashboardSnapshot) => {
        setData(snap);
        setApiError(null);
      })
      .catch(() => {
        setApiError("无法连接 Bot（:8787），请先启动 mm-bot");
      });

    connect();

    return () => {
      alive = false;
      if (retryTimer) window.clearTimeout(retryTimer);
      ws?.close();
    };
  }, []);

  return { data, connected, apiError };
}
