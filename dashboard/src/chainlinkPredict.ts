import type { ChainlinkMethod } from "./chainlinkModels";
import type { KronosPrediction } from "./kronosPredict";
import { formatPredictError, type PredictError } from "./kronosPredict";

export type ChainlinkPrediction = KronosPrediction & {
  source: "chainlink";
  method: ChainlinkMethod;
  method_meta?: string;
  current_price?: number;
};

export async function fetchChainlinkPrediction(input: {
  open_price: number;
  window_end_at: number;
  window_start_at?: number | null;
  method?: ChainlinkMethod;
  save_history?: boolean;
}): Promise<ChainlinkPrediction> {
  const res = await fetch("/api/predict/chainlink", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      open_price: input.open_price,
      window_end_at: input.window_end_at,
      window_start_at: input.window_start_at ?? undefined,
      method: input.method ?? "linear",
      save_history: input.save_history ?? false,
    }),
  });

  const json = (await res.json()) as ChainlinkPrediction & PredictError;
  if (!res.ok) {
    throw new Error(formatPredictError(json, res.status));
  }
  return json;
}
