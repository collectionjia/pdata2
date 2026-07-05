import { useMemo } from "react";
import type { PredictionRecord } from "./types";

function fmtUsd(v: number) {
  return `$${v.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function sourceLabel(source: string) {
  if (source === "chainlink") return "Chainlink";
  if (source === "hybrid") return "融合";
  if (source === "kronos") return "Kronos";
  return source;
}

function fmtUnix(unix: number) {
  return new Date(unix * 1000).toLocaleString("zh-CN", { hour12: false });
}

function fmtTime(iso: string) {
  return new Date(iso).toLocaleString("zh-CN", { hour12: false });
}

function hitLabel(hit: boolean | null | undefined) {
  if (hit === true) return "命中";
  if (hit === false) return "未中";
  return "待定";
}

function hitClass(hit: boolean | null | undefined) {
  if (hit === true) return "hit-yes";
  if (hit === false) return "hit-no";
  return "hit-pending";
}

export function PredictHistoryPanel({
  history,
  currentWindowEnd,
  embedded = false,
  onClear,
  clearing = false,
}: {
  history: PredictionRecord[];
  currentWindowEnd: number | null;
  embedded?: boolean;
  onClear?: () => void | Promise<void>;
  clearing?: boolean;
}) {
  const rounds = useMemo(() => {
    const map = new Map<number, PredictionRecord[]>();
    for (const item of history) {
      const list = map.get(item.window_end_at) ?? [];
      list.push(item);
      map.set(item.window_end_at, list);
    }
    return [...map.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([windowEndAt, items]) => ({
        windowEndAt,
        windowStartAt: items[0]?.window_start_at ?? windowEndAt - 300,
        marketTitle: items[0]?.market_title,
        items: [...items].sort(
          (a, b) =>
            new Date(b.generated_at).getTime() -
            new Date(a.generated_at).getTime(),
        ),
      }));
  }, [history]);

  const content =
    rounds.length === 0 ? (
      <div className="empty">暂无预测记录，每局开始后将自动保存主页 6 项预测</div>
    ) : (
      <div className="history-rounds">
        {rounds.map((round) => {
          const isCurrent = currentWindowEnd === round.windowEndAt;
          return (
            <div
              key={round.windowEndAt}
              className={`history-round${isCurrent ? " current" : ""}`}
            >
              <div className="history-round-head">
                <div>
                  <div className="history-round-title">
                    {round.marketTitle ?? `窗口 ${round.windowEndAt}`}
                    {isCurrent && <span className="history-badge">当前轮</span>}
                  </div>
                  <div className="history-round-time">
                    {fmtUnix(round.windowStartAt)} → {fmtUnix(round.windowEndAt)}
                  </div>
                </div>
                <div className="history-round-count">
                  {round.items.length} 条预测
                </div>
              </div>
              <div className="history-table-wrap">
                <table className="history-table">
                  <thead>
                    <tr>
                      <th>来源</th>
                      <th>方式</th>
                      <th>时间</th>
                      <th>开始价</th>
                      <th>预测结束价</th>
                      <th>价差</th>
                      <th>方向</th>
                      <th>实际结束价</th>
                      <th>命中</th>
                      <th>模型</th>
                    </tr>
                  </thead>
                  <tbody>
                    {round.items.map((item) => (
                      <tr key={item.id}>
                        <td>{sourceLabel(item.source ?? "kronos")}</td>
                        <td>{item.method ?? item.model_label}</td>
                        <td>{fmtTime(item.generated_at)}</td>
                        <td>{fmtUsd(item.window_start_price)}</td>
                        <td>{fmtUsd(item.predicted_close)}</td>
                        <td className={item.diff >= 0 ? "up" : "down"}>
                          {item.diff >= 0 ? "+" : ""}
                          {fmtUsd(item.diff)}
                        </td>
                        <td className={item.direction === "Up" ? "up" : "down"}>
                          {item.direction_cn}
                        </td>
                        <td>
                          {item.actual_close != null
                            ? fmtUsd(item.actual_close)
                            : "—"}
                        </td>
                        <td className={hitClass(item.hit)}>
                          {hitLabel(item.hit)}
                        </td>
                        <td>{item.model_label}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
      </div>
    );

  if (embedded) {
    return (
      <div className="predict-history embedded">
        {onClear && history.length > 0 && (
          <div className="predict-history-toolbar">
            <button
              type="button"
              className="predict-history-clear-btn"
              disabled={clearing}
              onClick={() => void onClear()}
            >
              {clearing ? "清空中…" : "清空历史"}
            </button>
          </div>
        )}
        {content}
        <p className="history-source-note">
          实际结束价来自预测{" "}
          <code>crypto-price</code> API 的 <code>closePrice</code> 字段（与 5
          分钟市场结算同源）
        </p>
      </div>
    );
  }

  return (
    <div className="card predict-history">
      <h2>预测历史</h2>
      {content}
    </div>
  );
}
