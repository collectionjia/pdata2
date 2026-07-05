import { useMemo, useState } from "react";
import {
  type EndTimeFilter,
  type StrategyFilter,
  filterOpportunities,
  resolveEndAt,
} from "./negriskFilters";
import {
  type ScanOpportunity,
  useNegRiskScan,
} from "./useNegRiskScan";

function fmtPct(v: number, digits = 1) {
  return `${v.toFixed(digits)}%`;
}

function fmtUsd(v: number) {
  return `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function fmtTime(iso: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fmtEndAt(opp: ScanOpportunity) {
  const endAt = resolveEndAt(opp);
  if (endAt == null) return "—";
  return new Date(endAt * 1000).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function statusLabel(status: string) {
  switch (status) {
    case "scanning":
      return "扫描中…";
    case "ready":
      return "已完成";
    case "error":
      return "出错";
    default:
      return "等待首次扫描";
  }
}

function OppRow({ opp }: { opp: ScanOpportunity }) {
  const title =
    opp.strategy === "sum_arb"
      ? opp.event_title
      : (opp.market_question ?? opp.event_title);

  return (
    <tr>
      <td>
        <span
          className={`negrisk-strategy-tag ${opp.strategy === "sum_arb" ? "arb" : "conviction"}`}
        >
          {opp.strategy_label}
        </span>
      </td>
      <td className="negrisk-title-cell">
        <a href={opp.polymarket_url} target="_blank" rel="noreferrer">
          {title}
        </a>
        {opp.neg_risk && <span className="negrisk-badge">NegRisk</span>}
        <div className="negrisk-note">{opp.note}</div>
      </td>
      <td className="mono">
        {opp.strategy === "sum_arb"
          ? opp.sum_best_ask != null
            ? opp.sum_best_ask.toFixed(3)
            : "—"
          : opp.best_price != null
            ? `${(opp.best_price * 100).toFixed(1)}¢`
            : "—"}
      </td>
      <td className="mono edge">{fmtPct(opp.edge_pct, 2)}</td>
      <td className="mono">{fmtPct(opp.implied_win_rate_pct, 1)}</td>
      <td className="mono">{fmtUsd(opp.min_liquidity_usd)}</td>
      <td className="mono">{fmtUsd(opp.volume_24h)}</td>
      <td className="mono negrisk-end-cell">{fmtEndAt(opp)}</td>
      <td className="mono">{opp.outcome_count}</td>
    </tr>
  );
}

export function NegRiskScreenPanel() {
  const { data, loading, triggerError, runScan } = useNegRiskScan();
  const [filter, setFilter] = useState<StrategyFilter>("all");
  const [endFilter, setEndFilter] = useState<EndTimeFilter>("all");

  const filtered = useMemo(
    () => filterOpportunities(data.opportunities, filter, endFilter),
    [data.opportunities, filter, endFilter],
  );

  const counts = useMemo(() => {
    const base = filterOpportunities(data.opportunities, "all", endFilter);
    const sumArb = base.filter((o) => o.strategy === "sum_arb").length;
    const high = base.filter((o) => o.strategy === "high_conviction").length;
    return { sumArb, high, all: base.length };
  }, [data.opportunities, endFilter]);

  return (
    <div className="negrisk-panel">
      <div className="negrisk-intro">
        <p>
          仅扫描 <strong>NegRisk 互斥事件</strong>（组内唯一一个选项最终获胜），最多{" "}
          {2000} 个活跃事件，筛选两种高胜率策略：
        </p>
        <ul>
          <li>
            <strong>全腿对冲套利</strong> — 组内全部 YES 腿最佳卖价之和 &lt; $1（排除
            Other/兜底项，且各腿隐含概率之和 ≈ 1）
          </li>
          <li>
            <strong>高确定性领头</strong> — 互斥组内 YES 价 88–99.2¢、明显领先次选项
          </li>
        </ul>
      </div>

      <div className="negrisk-toolbar">
        <div className="negrisk-status">
          <span className={`negrisk-status-dot ${data.status}`} />
          {statusLabel(data.status)}
          {data.events_scanned > 0 && (
            <span className="negrisk-meta">
              · 已扫 {data.events_scanned} 事件 / {data.markets_scanned} 市场
            </span>
          )}
          {data.finished_at && (
            <span className="negrisk-meta">· 更新 {fmtTime(data.finished_at)}</span>
          )}
        </div>
        <div className="negrisk-actions">
          <label className="negrisk-end-filter">
            <span>结束时间</span>
            <select
              className="predict-select negrisk-end-select"
              value={endFilter}
              onChange={(e) => setEndFilter(e.target.value as EndTimeFilter)}
            >
              <option value="all">全部</option>
              <option value="7d">7 天内</option>
              <option value="30d">30 天内</option>
              <option value="90d">90 天内</option>
              <option value="180d">180 天内</option>
              <option value="365d">1 年内</option>
            </select>
          </label>
          <button
            type="button"
            className="negrisk-filter-btn"
            data-active={filter === "all"}
            onClick={() => setFilter("all")}
          >
            全部 ({counts.all})
          </button>
          <button
            type="button"
            className="negrisk-filter-btn"
            data-active={filter === "sum_arb"}
            onClick={() => setFilter("sum_arb")}
          >
            套利 ({counts.sumArb})
          </button>
          <button
            type="button"
            className="negrisk-filter-btn"
            data-active={filter === "high_conviction"}
            onClick={() => setFilter("high_conviction")}
          >
            高确定性 ({counts.high})
          </button>
          <button
            type="button"
            className="negrisk-scan-btn"
            onClick={() => void runScan()}
            disabled={loading || data.status === "scanning"}
          >
            {data.status === "scanning" ? "扫描中…" : "立即扫描"}
          </button>
        </div>
      </div>

      {(data.error || triggerError) && (
        <div className="negrisk-error">{data.error ?? triggerError}</div>
      )}

      <div className="negrisk-table-wrap">
        <table className="negrisk-table">
          <thead>
            <tr>
              <th>策略</th>
              <th>市场</th>
              <th>价格/总和</th>
              <th>边际</th>
              <th>隐含胜率</th>
              <th>流动性</th>
              <th>24h 量</th>
              <th>结束时间 ↑</th>
              <th>选项数</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={9} className="negrisk-empty">
                  {data.status === "scanning"
                    ? "正在扫描全站市场，请稍候…"
                    : endFilter !== "all"
                      ? "当前结束时间条件下暂无结果"
                      : "暂无符合条件的筛选结果"}
                </td>
              </tr>
            ) : (
              filtered.map((opp) => (
                <OppRow
                  key={`${opp.strategy}-${opp.event_id}-${opp.market_slug ?? "group"}`}
                  opp={opp}
                />
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function NegRiskScreenSummary() {
  const { data } = useNegRiskScan(8000);
  const sumArb = data.opportunities.filter((o) => o.strategy === "sum_arb").length;
  const high = data.opportunities.filter(
    (o) => o.strategy === "high_conviction",
  ).length;

  return (
    <a href="/negrisk" className="card span-12 negrisk-summary-card negrisk-summary-link">
      <div className="negrisk-summary-head">
        <h2>NegRisk 全站筛选</h2>
        <span className={`negrisk-status-dot ${data.status}`} />
        <span className="negrisk-summary-status">{statusLabel(data.status)}</span>
        <span className="negrisk-summary-open">打开筛选页 →</span>
      </div>
      <div className="negrisk-summary-stats">
        <div>
          <div className="metric">{sumArb}</div>
          <div className="metric-label">全腿套利机会</div>
        </div>
        <div>
          <div className="metric">{high}</div>
          <div className="metric-label">高确定性领头</div>
        </div>
        <div>
          <div className="metric">{data.events_scanned || "—"}</div>
          <div className="metric-label">已扫描事件</div>
        </div>
      </div>
      {data.opportunities[0] && (
        <div className="negrisk-summary-top">
          最佳边际：{data.opportunities[0].strategy_label} ·{" "}
          {fmtPct(data.opportunities[0].edge_pct, 2)} ·{" "}
          {data.opportunities[0].event_title.slice(0, 48)}
        </div>
      )}
    </a>
  );
}
