import { useCallback, useEffect, useState } from "react";
import {
  fetchWalletStatus,
  tradeWallet,
  type WalletStatus,
} from "./walletApi";
import {
  loadWalletFormPrefs,
  saveWalletFormPrefs,
} from "./walletPrefsStore";

export function useWallet() {
  const [status, setStatus] = useState<WalletStatus>({ connected: false });
  const [trading, setTrading] = useState<"up" | "down" | null>(null);
  const [feedback, setFeedback] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);
  const [tradeAmount, setTradeAmountState] = useState(
    () => loadWalletFormPrefs().tradeAmount,
  );

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await fetchWalletStatus());
    } catch {
      setStatus({ connected: false });
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
    const id = setInterval(() => void refreshStatus(), 5000);
    return () => clearInterval(id);
  }, [refreshStatus]);

  const setTradeAmount = useCallback((value: string) => {
    setTradeAmountState(value);
    const prefs = loadWalletFormPrefs();
    saveWalletFormPrefs({ ...prefs, tradeAmount: value });
  }, []);

  const trade = useCallback(
    async (side: "up" | "down") => {
      const amount = Number(tradeAmount);
      if (!Number.isFinite(amount) || amount < 1) {
        setFeedback({
          kind: "err",
          text: "市价买单最低 $1.00，请在钱包链接中调整下单金额",
        });
        return;
      }

      setTrading(side);
      setFeedback(null);
      try {
        const result = await tradeWallet({ side, amount_usd: amount });
        if (result.ok) {
          setFeedback({
            kind: "ok",
            text: `买入 ${result.side ?? side} 成功 · $${amount.toFixed(2)} · 订单 ${result.order_id}`,
          });
        } else {
          setFeedback({ kind: "err", text: result.error ?? "下单失败" });
        }
      } catch (err) {
        setFeedback({
          kind: "err",
          text: err instanceof Error ? err.message : "下单失败",
        });
      } finally {
        setTrading(null);
      }
    },
    [tradeAmount],
  );

  const notify = useCallback((kind: "ok" | "err", text: string) => {
    setFeedback({ kind, text });
  }, []);

  return {
    status,
    trading,
    trade,
    tradeAmount,
    setTradeAmount,
    refreshStatus,
    feedback,
    notify,
    clearFeedback: () => setFeedback(null),
  };
}

export type WalletController = ReturnType<typeof useWallet>;
