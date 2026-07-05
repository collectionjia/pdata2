export type PredictEntry<T> = {
  id: string;
  label: string;
  result: T | null;
  error: string | null;
};

export type MultiPredictConclusion = {
  direction: "Up" | "Down" | null;
  direction_cn: string;
  up_count: number;
  down_count: number;
  total: number;
  avg_price: number | null;
  summary: string;
};

export function buildMultiPredictConclusion<T extends { direction: string; predicted_close: number }>(
  entries: PredictEntry<T>[],
): MultiPredictConclusion {
  const all = entries.filter((e) => e.result);
  const up_count = all.filter((e) => e.result!.direction === "Up").length;
  const down_count = all.filter((e) => e.result!.direction === "Down").length;
  const total = all.length;

  const avg_price =
    total > 0
      ? all.reduce((s, e) => s + e.result!.predicted_close, 0) / total
      : null;

  let direction: "Up" | "Down" | null = null;
  let direction_cn = "待定";
  if (up_count > down_count) {
    direction = "Up";
    direction_cn = "上涨 (Up)";
  } else if (down_count > up_count) {
    direction = "Down";
    direction_cn = "下跌 (Down)";
  } else if (total > 0) {
    direction_cn = "分歧";
  }

  let summary = "等待全部预测完成";
  if (total > 0) {
    if (direction === "Up") {
      summary = `${total} 项预测中 ${up_count} 项看涨，综合看${direction_cn}`;
    } else if (direction === "Down") {
      summary = `${total} 项预测中 ${down_count} 项看跌，综合看${direction_cn}`;
    } else {
      summary = `${total} 项预测分歧（涨 ${up_count} / 跌 ${down_count}）`;
    }
  }

  return {
    direction,
    direction_cn,
    up_count,
    down_count,
    total,
    avg_price,
    summary,
  };
}
