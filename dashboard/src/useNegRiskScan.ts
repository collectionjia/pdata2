import { useCallback, useEffect, useState } from "react";

export interface ScanLeg {
  question: string;
  slug: string;
  yes_token: string;
  best_ask: number | null;
  ask_size: number | null;
  midpoint: number | null;
}

export interface ScanOpportunity {
  strategy: string;
  strategy_label: string;
  event_id: string;
  event_title: string;
  event_slug: string;
  neg_risk: boolean;
  market_question: string | null;
  market_slug: string | null;
  outcome_count: number;
  sum_best_ask: number | null;
  edge_pct: number;
  best_price: number | null;
  implied_win_rate_pct: number;
  min_liquidity_usd: number;
  volume_24h: number;
  end_date: string | null;
  end_at: number | null;
  legs: ScanLeg[];
  polymarket_url: string;
  note: string;
}

export interface ScanSnapshot {
  status: string;
  started_at: string | null;
  finished_at: string | null;
  events_scanned: number;
  markets_scanned: number;
  opportunities: ScanOpportunity[];
  error: string | null;
}

const EMPTY: ScanSnapshot = {
  status: "idle",
  started_at: null,
  finished_at: null,
  events_scanned: 0,
  markets_scanned: 0,
  opportunities: [],
  error: null,
};

export function useNegRiskScan(pollMs = 5000) {
  const [data, setData] = useState<ScanSnapshot>(EMPTY);
  const [loading, setLoading] = useState(false);
  const [triggerError, setTriggerError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const resp = await fetch("/api/negrisk/scan");
      if (!resp.ok) return;
      const json = (await resp.json()) as ScanSnapshot;
      setData(json);
    } catch {
      /* ignore transient network errors */
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), pollMs);
    return () => window.clearInterval(id);
  }, [pollMs, refresh]);

  const runScan = useCallback(async () => {
    setLoading(true);
    setTriggerError(null);
    try {
      const resp = await fetch("/api/negrisk/scan/run", { method: "POST" });
      const json = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok) {
        setTriggerError(json.error ?? "启动扫描失败");
      } else {
        void refresh();
      }
    } catch (err) {
      setTriggerError(err instanceof Error ? err.message : "网络错误");
    } finally {
      setLoading(false);
    }
  }, [refresh]);

  return { data, loading, triggerError, refresh, runScan };
}
