import { useEffect, useRef } from "react";

const STORAGE_PREFIX = "pdata2_auto_order_window";

function autoOrderKey(windowEnd: number) {
  return `${STORAGE_PREFIX}:${windowEnd}`;
}

function hasHandledWindow(windowEnd: number) {
  try {
    return sessionStorage.getItem(autoOrderKey(windowEnd)) != null;
  } catch {
    return false;
  }
}

function markHandledWindow(windowEnd: number, result: "ordered" | "skipped") {
  try {
    sessionStorage.setItem(autoOrderKey(windowEnd), result);
  } catch {
    // ignore quota / private mode
  }
}

function inPriceRange(price: number, minCents: number, maxCents: number) {
  const cents = price * 100;
  return cents > minCents && cents < maxCents;
}

export function useAutoTpSlOrder(input: {
  enabled: boolean;
  minCents: number;
  maxCents: number;
  walletConnected: boolean;
  windowEnd: number | null;
  openPrice: string | null;
  direction: "Up" | "Down" | null;
  predictLoading: boolean;
  predictTotal: number;
  upPrice: string | null;
  downPrice: string | null;
  trade: (side: "up" | "down") => Promise<void>;
  trading: "up" | "down" | null;
  notify: (kind: "ok" | "err", text: string) => void;
}) {
  const runningRef = useRef(false);

  useEffect(() => {
    const {
      enabled,
      minCents,
      maxCents,
      walletConnected,
      windowEnd,
      openPrice,
      direction,
      predictLoading,
      predictTotal,
      upPrice,
      downPrice,
      trade,
      trading,
      notify,
    } = input;

    if (!enabled || !walletConnected || !windowEnd || !openPrice) return;
    if (minCents >= maxCents || minCents <= 0 || maxCents <= 0) return;
    if (predictLoading || predictTotal === 0 || !direction) return;
    if (trading !== null || runningRef.current) return;
    if (hasHandledWindow(windowEnd)) return;

    const side = direction === "Up" ? "up" : "down";
    const priceStr = side === "up" ? upPrice : downPrice;
    if (!priceStr) return;

    const price = Number(priceStr);
    if (!Number.isFinite(price) || price <= 0) return;

    const priceCents = (price * 100).toFixed(1);

    if (!inPriceRange(price, minCents, maxCents)) {
      markHandledWindow(windowEnd, "skipped");
      notify(
        "ok",
        `自动下单跳过：预测 ${direction} 现价 ${priceCents}¢ 不在 (${minCents}, ${maxCents})¢ 内，本局不下单`,
      );
      return;
    }

    runningRef.current = true;
    markHandledWindow(windowEnd, "ordered");

    void (async () => {
      try {
        await trade(side);
      } finally {
        runningRef.current = false;
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 每局预测就绪后触发一次
  }, [
    input.enabled,
    input.minCents,
    input.maxCents,
    input.walletConnected,
    input.windowEnd,
    input.openPrice,
    input.direction,
    input.predictLoading,
    input.predictTotal,
    input.upPrice,
    input.downPrice,
    input.trading,
  ]);
}
