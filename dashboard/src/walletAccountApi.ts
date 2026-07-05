export type WalletOrderView = {
  id: string;
  side: string;
  outcome: string;
  price: string;
  size: string;
  size_matched: string;
  status: string;
  market_price?: string | null;
};

export type WalletPositionView = {
  side: string;
  outcome: string;
  token_id: string;
  size: string;
  entry_price?: string | null;
  market_price?: string | null;
  bid_price?: string | null;
  value_usd?: string | null;
};

export type WalletAccount = {
  connected: boolean;
  balance?: string | null;
  orders: WalletOrderView[];
  positions: WalletPositionView[];
  error?: string;
};

export type WalletSellResult = {
  ok: boolean;
  order_id?: string;
  side?: string;
  price?: string;
  size?: string;
  error?: string;
};

export async function fetchWalletAccount(): Promise<WalletAccount> {
  const res = await fetch("/api/wallet/account");
  const data = (await res.json()) as WalletAccount;
  if (!res.ok) {
    throw new Error(data.error ?? `HTTP ${res.status}`);
  }
  return data;
}

export async function sellWalletPosition(input: {
  side: "up" | "down";
  size?: number;
  token_id?: string;
}) {
  const res = await fetch("/api/wallet/sell", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await res.json()) as WalletSellResult;
}
