import type { ChainlinkMethod } from "./chainlinkModels";
import type { ChainlinkPrediction } from "./chainlinkPredict";
import { HYBRID_METHODS, type HybridMethod } from "./hybridModels";
import type { KronosPrediction } from "./kronosPredict";
import type { PredictEntry } from "./multiPredictConclusion";

export type HybridPrediction = {
  predicted_close: number;
  open_price: number;
  window_start_price: number;
  window_end_price: number;
  diff: number;
  direction: "Up" | "Down";
  direction_cn: string;
  window_end_at: number;
  window_start_at: number | null;
  method: HybridMethod;
  model_label: string;
  source: "hybrid";
};

function directionFromPrice(open: number, close: number): {
  direction: "Up" | "Down";
  direction_cn: string;
} {
  const up = close >= open;
  return {
    direction: up ? "Up" : "Down",
    direction_cn: up ? "上涨 (Up)" : "下跌 (Down)",
  };
}

function buildHybridResult(input: {
  method: HybridMethod;
  label: string;
  predicted_close: number;
  open_price: number;
  window_end_at: number;
  window_start_at: number | null;
}): HybridPrediction {
  const { direction, direction_cn } = directionFromPrice(
    input.open_price,
    input.predicted_close,
  );
  return {
    predicted_close: Math.round(input.predicted_close * 100) / 100,
    open_price: input.open_price,
    window_start_price: input.open_price,
    window_end_price: input.predicted_close,
    diff: Math.round((input.predicted_close - input.open_price) * 100) / 100,
    direction,
    direction_cn,
    window_end_at: input.window_end_at,
    window_start_at: input.window_start_at,
    method: input.method,
    model_label: input.label,
    source: "hybrid",
  };
}

function chainlinkPrice(
  chainlink: Record<ChainlinkMethod, ChainlinkPrediction | null>,
  method: ChainlinkMethod,
): number | null {
  return chainlink[method]?.predicted_close ?? null;
}

function chainlinkAvg(
  chainlink: Record<ChainlinkMethod, ChainlinkPrediction | null>,
): number | null {
  const prices = Object.values(chainlink)
    .map((r) => r?.predicted_close)
    .filter((p): p is number => p != null);
  if (prices.length === 0) return null;
  return prices.reduce((s, p) => s + p, 0) / prices.length;
}

function consensusPrice(
  kronos: KronosPrediction,
  chainlink: Record<ChainlinkMethod, ChainlinkPrediction | null>,
  open: number,
): number {
  const sources: { price: number; up: boolean }[] = [
    {
      price: kronos.predicted_close,
      up: kronos.predicted_close >= open,
    },
  ];
  for (const r of Object.values(chainlink)) {
    if (!r) continue;
    sources.push({ price: r.predicted_close, up: r.predicted_close >= open });
  }
  const upVotes = sources.filter((s) => s.up).length;
  const downVotes = sources.length - upVotes;
  const majorityUp = upVotes > downVotes;
  const majorityDown = downVotes > upVotes;
  const pool = sources.filter((s) =>
    majorityUp ? s.up : majorityDown ? !s.up : true,
  );
  const use = pool.length > 0 ? pool : sources;
  return use.reduce((s, x) => s + x.price, 0) / use.length;
}

export function buildHybridEntries(input: {
  kronos: KronosPrediction | null;
  kronosError: string | null;
  chainlink: Record<ChainlinkMethod, ChainlinkPrediction | null>;
  openPrice: number;
  windowEnd: number;
  windowStart: number | null;
}): PredictEntry<HybridPrediction>[] {
  const meta = {
    open_price: input.openPrice,
    window_end_at: input.windowEnd,
    window_start_at: input.windowStart,
  };

  if (input.kronosError) {
    return HYBRID_METHODS.map((m) => ({
      id: m.id,
      label: m.label,
      result: null,
      error: input.kronosError,
    }));
  }

  if (!input.kronos) {
    return HYBRID_METHODS.map((m) => ({
      id: m.id,
      label: m.label,
      result: null,
      error: "Kronos 预测未完成",
    }));
  }

  const k = input.kronos;
  const cl = input.chainlink;
  const open = input.openPrice;

  const ewma = chainlinkPrice(cl, "ewma");
  const clAvg = chainlinkAvg(cl);

  const computed: Record<HybridMethod, HybridPrediction | null> = {
    blend_avg: null,
    blend_ewma: null,
    blend_consensus: null,
  };

  const errors: Partial<Record<HybridMethod, string>> = {};

  if (clAvg != null) {
    computed.blend_avg = buildHybridResult({
      method: "blend_avg",
      label: "双源均价",
      predicted_close: (k.predicted_close + clAvg) / 2,
      ...meta,
    });
  } else {
    errors.blend_avg = "Chainlink 数据不足";
  }

  if (ewma != null) {
    computed.blend_ewma = buildHybridResult({
      method: "blend_ewma",
      label: "Kronos × EWMA",
      predicted_close: (k.predicted_close + ewma) / 2,
      ...meta,
    });
  } else {
    errors.blend_ewma = "Chainlink EWMA 不可用";
  }

  const validChainlink = Object.values(cl).some((r) => r != null);
  if (validChainlink) {
    computed.blend_consensus = buildHybridResult({
      method: "blend_consensus",
      label: "共识融合",
      predicted_close: consensusPrice(k, cl, open),
      ...meta,
    });
  } else {
    errors.blend_consensus = "Chainlink 数据不足";
  }

  return HYBRID_METHODS.map((m) => ({
    id: m.id,
    label: m.label,
    result: computed[m.id],
    error: errors[m.id] ?? null,
  }));
}
