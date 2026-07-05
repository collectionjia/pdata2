import type { ChainlinkPrediction } from "./chainlinkPredict";
import type { ChainlinkMethod } from "./chainlinkModels";
import type { KronosPrediction } from "./kronosPredict";
import type { KronosModelSize } from "./kronosModels";
import type { PredictionRecord } from "./types";

function asDirection(v: string): "Up" | "Down" {
  return v.toLowerCase() === "down" ? "Down" : "Up";
}

export function recordToKronos(record: PredictionRecord): KronosPrediction {
  return {
    predicted_close: record.predicted_close,
    open_price: record.window_start_price,
    window_start_price: record.window_start_price,
    window_end_price: record.predicted_close,
    diff: record.diff,
    direction: asDirection(record.direction),
    direction_cn: record.direction_cn,
    pred_len: record.pred_len,
    lookback: 0,
    model: record.model_label,
    model_size: record.model_size as KronosModelSize,
    model_label: record.model_label,
    device: "",
    window_end_at: record.window_end_at,
    window_start_at: record.window_start_at,
    generated_at: record.generated_at,
    source: "Kronos",
    repo: "https://github.com/shiyu-coder/Kronos",
    path: [],
  };
}

export function recordToChainlink(record: PredictionRecord): ChainlinkPrediction {
  return {
    ...recordToKronos(record),
    source: "chainlink",
    method: (record.method ?? record.model_size) as ChainlinkMethod,
    model: "Chainlink BTC/USD Stream",
  };
}

export function latestHistoryFor(
  history: PredictionRecord[],
  windowEnd: number,
  source: string,
) {
  return history.find(
    (h) => h.window_end_at === windowEnd && h.source === source,
  );
}

export function latestRevertHistory(
  history: PredictionRecord[],
  windowEnd: number,
) {
  return history.find(
    (h) =>
      h.window_end_at === windowEnd &&
      h.source === "chainlink" &&
      (h.method === "revert" || h.model_label === "均值回归"),
  );
}
