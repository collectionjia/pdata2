export interface BookLevel {
  price: string;
  size: string;
}

export interface EventLog {
  time: string;
  kind: string;
  message: string;
}

export interface PredictionRecord {
  id: string;
  window_end_at: number;
  window_start_at: number | null;
  market_slug: string | null;
  market_title: string | null;
  window_start_price: number;
  predicted_close: number;
  diff: number;
  direction: string;
  direction_cn: string;
  model_size: string;
  model_label: string;
  pred_len: number;
  generated_at: string;
  source: string;
  method: string | null;
  actual_close?: number | null;
  hit?: boolean | null;
}

export interface DashboardSnapshot {
  status: string;
  started_at: string;
  market_title: string | null;
  market_slug: string | null;
  up_price: string | null;
  down_price: string | null;
  token_id: string;
  down_token_id: string | null;
  deposit_wallet: string;
  spread: string;
  order_size: string;
  inventory: string;
  fair: string | null;
  bid: string | null;
  ask: string | null;
  best_bid: string | null;
  best_ask: string | null;
  mid: string | null;
  bids: BookLevel[];
  asks: BookLevel[];
  down_best_bid: string | null;
  down_best_ask: string | null;
  down_mid: string | null;
  down_bids: BookLevel[];
  down_asks: BookLevel[];
  quote_count: number;
  fill_count: number;
  last_quote_at: string | null;
  last_event_at: string | null;
  window_end_at: number | null;
  btc_open_price: string | null;
  btc_current_price: string | null;
  events: EventLog[];
  prediction_history: PredictionRecord[];
}
