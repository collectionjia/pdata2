import type { KronosModelSize } from "./kronosModels";

export type KronosPrediction = {
  predicted_close: number;
  open_price: number;
  window_start_price: number;
  window_end_price: number;
  diff: number;
  direction: "Up" | "Down";
  direction_cn: string;
  pred_len: number;
  lookback: number;
  model: string;
  model_size: KronosModelSize;
  model_label: string;
  device: string;
  window_end_at: number;
  window_start_at: number | null;
  generated_at: string;
  source: string;
  method?: string;
  repo: string;
  path: { time: string; close: number }[];
};

export type PredictError = {
  error?: string;
  detail?: unknown;
  hint?: string;
};

export function formatPredictError(json: PredictError, status: number): string {
  if (json.error) return json.error;
  if (typeof json.detail === "string") return json.detail;
  if (Array.isArray(json.detail)) {
    const parts = json.detail
      .map((d) =>
        typeof d === "object" && d && "msg" in d
          ? String((d as { msg?: string }).msg ?? "")
          : "",
      )
      .filter(Boolean);
    if (parts.length > 0) return parts.join("; ");
  }
  if (json.hint) return json.hint;
  return `预测请求失败 (${status})`;
}

export async function fetchKronosPrediction(input: {
  open_price: number;
  window_end_at: number;
  window_start_at?: number | null;
  model_size?: KronosModelSize;
  save_history?: boolean;
}): Promise<KronosPrediction> {
  const res = await fetch("/api/predict", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      open_price: input.open_price,
      window_end_at: input.window_end_at,
      window_start_at: input.window_start_at ?? undefined,
      model_size: input.model_size ?? "mini",
      save_history: input.save_history ?? false,
    }),
  });

  const json = (await res.json()) as KronosPrediction & PredictError;
  if (!res.ok) {
    throw new Error(formatPredictError(json, res.status));
  }
  return json;
}
