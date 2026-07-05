import type { PredictionRecord } from "./types";

export const MAIN_PREDICT_SOURCES = ["chainlink", "hybrid"] as const;

export const MAIN_CHAINLINK_METHODS = ["linear", "ewma", "revert"] as const;
export const MAIN_HYBRID_METHODS = [
  "blend_avg",
  "blend_ewma",
  "blend_consensus",
] as const;

export function isMainPredictRecord(record: PredictionRecord) {
  const source = record.source?.toLowerCase() ?? "";
  const method = (record.method ?? record.model_size ?? "").toLowerCase();
  if (source === "chainlink") {
    return (MAIN_CHAINLINK_METHODS as readonly string[]).includes(method);
  }
  if (source === "hybrid") {
    return (MAIN_HYBRID_METHODS as readonly string[]).includes(method);
  }
  return false;
}

export function filterMainPredictHistory(history: PredictionRecord[]) {
  return history.filter(isMainPredictRecord);
}
