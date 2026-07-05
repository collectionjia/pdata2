import type { WalletStatus } from "./walletApi";

export type TpSlSettings = {
  enabled: boolean;
  take_profit_cents: number;
  stop_loss_cents: number;
  auto_order_enabled: boolean;
  auto_order_min_cents: number;
  auto_order_max_cents: number;
};

export type OpenPosition = {
  id: string;
  side: string;
  token_id: string;
  entry_price: string;
  size: string;
  created_at: string;
};

export type WalletStatusExt = WalletStatus & {
  persistent?: boolean;
  tpsl?: TpSlSettings;
  open_positions?: number;
};

export type TpSlState = {
  tpsl: TpSlSettings;
  positions: OpenPosition[];
};

export async function fetchTpSl(): Promise<TpSlState> {
  const res = await fetch("/api/wallet/tpsl");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<TpSlState>;
}

export async function saveTpSl(input: TpSlSettings): Promise<TpSlSettings> {
  const res = await fetch("/api/wallet/tpsl", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const json = (await res.json()) as { ok: boolean; tpsl?: TpSlSettings; error?: string };
  if (!json.ok || !json.tpsl) {
    throw new Error(json.error ?? "保存失败");
  }
  return json.tpsl;
}
