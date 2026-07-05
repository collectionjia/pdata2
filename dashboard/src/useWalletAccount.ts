import { useCallback, useEffect, useState } from "react";
import {
  fetchWalletAccount,
  sellWalletPosition,
  type WalletAccount,
} from "./walletAccountApi";

export function useWalletAccount(connected: boolean) {
  const [account, setAccount] = useState<WalletAccount | null>(null);
  const [loading, setLoading] = useState(false);
  const [selling, setSelling] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!connected) {
      setAccount(null);
      return;
    }
    setLoading(true);
    try {
      setAccount(await fetchWalletAccount());
    } catch {
      setAccount({ connected: true, orders: [], positions: [] });
    } finally {
      setLoading(false);
    }
  }, [connected]);

  useEffect(() => {
    void refresh();
    if (!connected) return;
    const id = setInterval(() => void refresh(), 5000);
    return () => clearInterval(id);
  }, [connected, refresh]);

  const sell = useCallback(
    async (side: "up" | "down", size?: number, tokenId?: string) => {
      const key = `${tokenId ?? side}-${size ?? "all"}`;
      setSelling(key);
      setMessage(null);
      setError(null);
      try {
        const result = await sellWalletPosition({
          side,
          size,
          token_id: tokenId,
        });
        if (result.ok) {
          setMessage(
            `卖出 ${result.side ?? side} 成功 · ${result.size} @ ${result.price} · 订单 ${result.order_id}`,
          );
          await refresh();
          return true;
        }
        setError(result.error ?? "卖出失败");
        return false;
      } catch (err) {
        setError(err instanceof Error ? err.message : "卖出失败");
        return false;
      } finally {
        setSelling(null);
      }
    },
    [refresh],
  );

  return {
    account,
    loading,
    refresh,
    sell,
    selling,
    message,
    error,
    clearFeedback: () => {
      setMessage(null);
      setError(null);
    },
  };
}
