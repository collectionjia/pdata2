export type WalletStatus = {
  connected: boolean;
  persistent?: boolean;
  deposit_wallet?: string | null;
  signer_address?: string | null;
  tpsl?: {
    enabled: boolean;
    take_profit_cents: number;
    stop_loss_cents: number;
  };
  open_positions?: number;
};

export type WalletTestResult = {
  ok: boolean;
  deposit_wallet?: string;
  signer_address?: string | null;
  error?: string;
};

export type WalletTradeResult = {
  ok: boolean;
  order_id?: string;
  side?: string;
  price?: string;
  size?: string;
  amount_usd?: number;
  error?: string;
};

async function parseJson<T>(res: Response): Promise<T> {
  const data = (await res.json()) as T;
  return data;
}

export type WalletDeriveApiResult = {
  ok: boolean;
  api_key?: string;
  api_secret?: string;
  api_passphrase?: string;
  signer_address?: string;
  error?: string;
};

export async function deriveWalletApiCredentials(input: {
  private_key: string;
  deposit_wallet?: string;
}) {
  const res = await fetch("/api/wallet/derive-api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJson<WalletDeriveApiResult>(res);
}

export async function fetchWalletStatus() {
  const res = await fetch("/api/wallet/status");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parseJson<WalletStatus>(res);
}

export async function testWalletConnection(input: {
  private_key: string;
  deposit_wallet: string;
  api_key?: string;
  api_secret?: string;
  api_passphrase?: string;
}) {
  const res = await fetch("/api/wallet/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJson<WalletTestResult>(res);
}

export async function disconnectWallet() {
  const res = await fetch("/api/wallet/disconnect", { method: "POST" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parseJson<{ ok: boolean }>(res);
}

export async function tradeWallet(input: {
  side: "up" | "down";
  amount_usd: number;
}) {
  const res = await fetch("/api/wallet/trade", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJson<WalletTradeResult>(res);
}
