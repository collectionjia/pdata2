import type { ChainlinkPrediction } from "./chainlinkPredict";
import type { HybridPrediction } from "./hybridPredict";

export async function recordPredictHistory(
  payload: ChainlinkPrediction | HybridPrediction | Record<string, unknown>,
) {
  const res = await fetch("/api/predict/record", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? `保存预测历史失败 (${res.status})`);
  }
}

export async function clearPredictHistory() {
  const res = await fetch("/api/predict/history/clear", { method: "POST" });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? `清空预测历史失败 (${res.status})`);
  }
}

export function hybridToHistoryPayload(h: HybridPrediction) {
  return {
    ...h,
    window_start_price: h.open_price,
    window_end_price: h.predicted_close,
    generated_at: new Date().toISOString(),
    pred_len: 0,
    model_size: h.method,
  };
}
