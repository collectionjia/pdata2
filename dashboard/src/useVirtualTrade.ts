import { useCallback, useEffect, useState } from "react";
import type { KronosPrediction } from "./kronosPredict";
import type { ChainlinkPrediction } from "./chainlinkPredict";
import { fetchChainlinkPrediction } from "./chainlinkPredict";
import type { PredictionRecord } from "./types";
import { latestRevertHistory } from "./predictionFromHistory";
import {
  hasVirtualTraded,
  loadVirtualState,
  resetVirtualAccount,
  resolveVirtualSide,
  tryPlaceVirtualOrder,
  trySettleVirtualOrders,
  updateVirtualConfig,
  type VirtualState,
} from "./virtualTradeStore";

function latestActualClose(
  history: PredictionRecord[],
  windowEnd: number,
): { openPrice: number; actualClose: number } | null {
  const rec = history.find(
    (h) => h.window_end_at === windowEnd && h.actual_close != null,
  );
  if (!rec || rec.actual_close == null) return null;
  return {
    openPrice: rec.window_start_price,
    actualClose: rec.actual_close,
  };
}

function revertDirectionForWindow(input: {
  windowEnd: number;
  openPrice: string | null;
  windowStart: number | null;
  predictionHistory: PredictionRecord[];
  chainlink: ChainlinkPrediction | null;
}): string | null {
  const hist = latestRevertHistory(input.predictionHistory, input.windowEnd);
  if (hist) return hist.direction;

  if (
    input.chainlink?.method === "revert" &&
    input.chainlink.window_end_at === input.windowEnd
  ) {
    return input.chainlink.direction;
  }

  return null;
}

export function useVirtualTrade(input: {
  windowEnd: number | null;
  windowStart: number | null;
  openPrice: string | null;
  upPrice: string | null;
  downPrice: string | null;
  kronos: KronosPrediction | null;
  chainlink: ChainlinkPrediction | null;
  predictionHistory: PredictionRecord[];
}) {
  const [state, setState] = useState<VirtualState>(() => loadVirtualState());
  const [lastAction, setLastAction] = useState<string | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [revertDirection, setRevertDirection] = useState<string | null>(null);

  useEffect(() => {
    if (!input.windowEnd || !input.openPrice) {
      setRevertDirection(null);
      return;
    }

    const cached = revertDirectionForWindow({
      windowEnd: input.windowEnd,
      openPrice: input.openPrice,
      windowStart: input.windowStart,
      predictionHistory: input.predictionHistory,
      chainlink: input.chainlink,
    });
    if (cached) {
      setRevertDirection(cached);
      return;
    }

    const open = Number(input.openPrice);
    if (!Number.isFinite(open) || open <= 0) {
      setRevertDirection(null);
      return;
    }

    let cancelled = false;
    void fetchChainlinkPrediction({
      open_price: open,
      window_end_at: input.windowEnd,
      window_start_at: input.windowStart,
      method: "revert",
    })
      .then((data) => {
        if (!cancelled && data.window_end_at === input.windowEnd) {
          setRevertDirection(data.direction);
        }
      })
      .catch(() => {
        if (!cancelled) setRevertDirection(null);
      });

    return () => {
      cancelled = true;
    };
  }, [
    input.windowEnd,
    input.windowStart,
    input.openPrice,
    input.predictionHistory,
    input.chainlink?.method,
    input.chainlink?.direction,
    input.chainlink?.window_end_at,
  ]);

  useEffect(() => {
    if (!state.enabled || !input.windowEnd || !input.windowStart) return;

    const kDir = input.kronos?.direction ?? null;
    const cDir = input.chainlink?.direction ?? null;
    const rDir =
      revertDirection ??
      revertDirectionForWindow({
        windowEnd: input.windowEnd,
        openPrice: input.openPrice,
        windowStart: input.windowStart,
        predictionHistory: input.predictionHistory,
        chainlink: input.chainlink,
      });
    const side = resolveVirtualSide(state.condition, kDir, cDir, rDir);
    if (!side) return;
    if (hasVirtualTraded(input.windowEnd)) return;

    const priceStr = side === "up" ? input.upPrice : input.downPrice;
    if (!priceStr) return;
    const entryPrice = Number(priceStr);
    if (!Number.isFinite(entryPrice) || entryPrice <= 0) return;

    const result = tryPlaceVirtualOrder({
      windowEnd: input.windowEnd,
      windowStart: input.windowStart,
      side,
      entryPrice,
      betAmount: state.bet_amount,
      kronosDirection: kDir,
      chainlinkDirection: cDir,
      revertDirection: rDir,
    });

    setState(result.state);
    if (result.ok) {
      const signal =
        state.condition === "revert"
          ? "均值回归"
          : state.condition === "kronos"
            ? "Kronos"
            : state.condition === "chainlink"
              ? "Chainlink"
              : "双引擎一致";
      setLastAction(
        `虚拟下单 ${side === "up" ? "Up" : "Down"} · ${signal} · $${state.bet_amount.toFixed(2)} @ ${(entryPrice * 100).toFixed(1)}¢`,
      );
      setLastError(null);
    } else if (result.error !== "本局已下单") {
      setLastError(result.error);
    }
  }, [
    state.enabled,
    state.condition,
    state.bet_amount,
    input.windowEnd,
    input.windowStart,
    input.openPrice,
    input.upPrice,
    input.downPrice,
    input.kronos?.direction,
    input.kronos?.window_end_at,
    input.chainlink?.direction,
    input.chainlink?.window_end_at,
    input.chainlink?.method,
    input.predictionHistory,
    revertDirection,
  ]);

  useEffect(() => {
    const current = loadVirtualState();
    if (!current.enabled) return;

    const unsettled = current.orders.filter((o) => !o.settled);
    if (unsettled.length === 0) return;

    let next = current;
    let changed = false;

    for (const order of unsettled) {
      const actual = latestActualClose(input.predictionHistory, order.window_end_at);
      if (!actual) continue;
      next = trySettleVirtualOrders({
        windowEnd: order.window_end_at,
        openPrice: actual.openPrice,
        actualClose: actual.actualClose,
      });
      changed = true;
    }

    if (changed) {
      setState(next);
      const latest = next.settlements[0];
      if (latest) {
        setLastAction(
          `结算 ${latest.hit ? "命中" : "未中"} · ${latest.pnl >= 0 ? "+" : ""}$${latest.pnl.toFixed(2)} · 余额 $${latest.balance_after.toFixed(2)}`,
        );
      }
    }
  }, [input.predictionHistory, state.enabled]);

  const patchConfig = useCallback(
    (patch: Parameters<typeof updateVirtualConfig>[0]) => {
      setState(updateVirtualConfig(patch));
    },
    [],
  );

  const resetAccount = useCallback((initialBalance?: number) => {
    setState(resetVirtualAccount(initialBalance));
    setLastAction("账户已重置");
    setLastError(null);
  }, []);

  return {
    state,
    patchConfig,
    resetAccount,
    lastAction,
    lastError,
    revertDirection,
  };
}
