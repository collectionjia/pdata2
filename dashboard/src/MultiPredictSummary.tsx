import type { ChainlinkPrediction } from "./chainlinkPredict";
import type { HybridPrediction } from "./hybridPredict";
import type { MultiPredictConclusion, PredictEntry } from "./multiPredictConclusion";

type RowPrediction = ChainlinkPrediction | HybridPrediction;

function fmtUsd(v: number | string | null | undefined) {
  if (v == null) return "—";
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return "—";
  return `$${n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtDiff(diff: number) {
  const sign = diff >= 0 ? "+" : "";
  return `${sign}${fmtUsd(diff)}`;
}

function fmtTimeEt(unix: number | null, withDate = true) {
  if (unix == null) return "—";
  const opts: Intl.DateTimeFormatOptions = {
    timeZone: "America/New_York",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  };
  if (withDate) {
    opts.month = "long";
    opts.day = "numeric";
  }
  return new Intl.DateTimeFormat("zh-CN", opts).format(new Date(unix * 1000)) + " ET";
}

function fmtWindowEt(unix: number | null) {
  return fmtTimeEt(unix, true);
}

function fmtPredictTimeEt(unix: number | null) {
  return fmtTimeEt(unix, true);
}

function fmtWindowRangeEt(windowStart: number | null, windowEnd: number | null) {
  if (windowStart == null || windowEnd == null) return null;
  const start = fmtWindowEt(windowStart);
  const end = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "America/New_York",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(windowEnd * 1000));
  return `${start} – ${end} ET`;
}

function PredictRow({
  entry,
  windowStart,
  windowEnd,
  openPrice,
}: {
  entry: PredictEntry<RowPrediction>;
  windowStart: number | null;
  windowEnd: number | null;
  openPrice: string | null;
}) {
  const r = entry.result;
  const startUnix = r?.window_start_at ?? windowStart;
  const endUnix = r?.window_end_at ?? windowEnd;
  const startPrice = r?.window_start_price ?? r?.open_price ?? openPrice;

  if (entry.error) {
    return (
      <div className="multi-predict-row error">
        <span className="multi-predict-row-name">{entry.label}</span>
        <span className="multi-predict-row-start">{fmtWindowEt(startUnix)}</span>
        <span className="multi-predict-row-open">{fmtUsd(startPrice)}</span>
        <span className="multi-predict-row-pred-time">
          {fmtPredictTimeEt(endUnix)}
        </span>
        <span className="multi-predict-row-err">{entry.error}</span>
      </div>
    );
  }
  if (!r) {
    return (
      <div className="multi-predict-row pending">
        <span className="multi-predict-row-name">{entry.label}</span>
        <span className="multi-predict-row-start">{fmtWindowEt(startUnix)}</span>
        <span className="multi-predict-row-open">{fmtUsd(startPrice)}</span>
        <span className="multi-predict-row-pred-time">
          {fmtPredictTimeEt(endUnix)}
        </span>
        <span className="multi-predict-row-pending">计算中…</span>
      </div>
    );
  }
  const up = r.direction === "Up";
  return (
    <div className="multi-predict-row">
      <span className="multi-predict-row-name">{entry.label}</span>
      <span className="multi-predict-row-start">{fmtWindowEt(startUnix)}</span>
      <span className="multi-predict-row-open">{fmtUsd(startPrice)}</span>
      <span className="multi-predict-row-pred-time">{fmtPredictTimeEt(endUnix)}</span>
      <span className="multi-predict-row-price">{fmtUsd(r.predicted_close)}</span>
      <span className={`multi-predict-row-dir ${up ? "up" : "down"}`}>
        {up ? "上涨" : "下跌"}
      </span>
      <span className={`multi-predict-row-diff ${up ? "up" : "down"}`}>
        {fmtDiff(r.diff)}
      </span>
    </div>
  );
}

function PredictTableGroup({
  title,
  className,
  entries,
  windowStart,
  windowEnd,
  openPrice,
  showWindowOpen,
}: {
  title: string;
  className?: string;
  entries: PredictEntry<RowPrediction>[];
  windowStart: number | null;
  windowEnd: number | null;
  openPrice: string | null;
  showWindowOpen?: boolean;
}) {
  return (
    <div className={`multi-predict-group ${className ?? ""}`.trim()}>
      <h3>{title}</h3>
      <div className="multi-predict-table-head">
        <span>方式</span>
        <span>开始时间</span>
        <span>开始价</span>
        <span>预测时间</span>
        <span>预测价</span>
        <span>方向</span>
        <span>价差</span>
      </div>
      {showWindowOpen && openPrice && windowStart != null && (
        <div className="multi-predict-row window-open">
          <span className="multi-predict-row-name">本局开始价</span>
          <span className="multi-predict-row-start">{fmtWindowEt(windowStart)}</span>
          <span className="multi-predict-row-open target">{fmtUsd(openPrice)}</span>
          <span className="multi-predict-row-pred-time">
            {windowEnd != null ? fmtPredictTimeEt(windowEnd) : "—"}
          </span>
          <span className="multi-predict-row-meta">预测目标为窗口结束时刻价格</span>
        </div>
      )}
      {entries.map((e) => (
        <PredictRow
          key={e.id}
          entry={e}
          windowStart={windowStart}
          windowEnd={windowEnd}
          openPrice={openPrice}
        />
      ))}
    </div>
  );
}

export function MultiPredictSummary({
  loading,
  chainlinkEntries,
  hybridEntries,
  conclusion,
  openPrice,
  windowStart,
  windowEnd,
  marketTitle,
  onRePredict,
}: {
  loading: boolean;
  chainlinkEntries: PredictEntry<ChainlinkPrediction>[];
  hybridEntries: PredictEntry<HybridPrediction>[];
  conclusion: MultiPredictConclusion;
  openPrice: string | null;
  windowStart: number | null;
  windowEnd: number | null;
  marketTitle: string | null;
  onRePredict: () => void;
}) {
  const dirClass =
    conclusion.direction === "Up"
      ? "up"
      : conclusion.direction === "Down"
        ? "down"
        : "neutral";

  const windowRange =
    fmtWindowRangeEt(windowStart, windowEnd) ??
    (marketTitle ? marketTitle : null);

  return (
    <div className="card span-12 multi-predict-summary">
      <div className="multi-predict-header">
        <div>
          <h2>Chainlink 综合预测</h2>
          <p className="predict-desc">
            Chainlink 3 方式 + Kronos 融合 3 方式，共 6 项按多数方向给出综合结论
            {windowRange ? ` · ${windowRange}` : ""}
            {openPrice ? ` · 开始价 ${fmtUsd(openPrice)}` : ""}
          </p>
        </div>
        <div className="multi-predict-header-actions">
          <button
            type="button"
            className="multi-predict-retry-btn"
            onClick={onRePredict}
            disabled={loading || !openPrice || windowEnd == null}
          >
            {loading ? "预测中…" : "重新预测"}
          </button>
          <span className="predict-auto-status">
            {loading
              ? "预测中…"
              : conclusion.total > 0
                ? "本局已预测"
                : "等待本局开始"}
          </span>
        </div>
      </div>

      <div className="multi-predict-body-row">
        <div className={`multi-predict-conclusion ${dirClass}`}>
          <div className="multi-predict-conclusion-main">
            <span className="multi-predict-conclusion-label">综合结论</span>
            <span className={`multi-predict-conclusion-dir ${dirClass}`}>
              {loading && conclusion.total === 0
                ? "计算中…"
                : conclusion.direction_cn}
            </span>
          </div>
          <div className="multi-predict-conclusion-stats">
            {conclusion.avg_price != null && (
              <span>
                6 项均价 <strong>{fmtUsd(conclusion.avg_price)}</strong>
              </span>
            )}
            {conclusion.total > 0 && (
              <span>
                涨 <strong className="up">{conclusion.up_count}</strong> / 跌{" "}
                <strong className="down">{conclusion.down_count}</strong>
              </span>
            )}
          </div>
          {conclusion.total > 0 && (
            <p className="multi-predict-conclusion-summary">{conclusion.summary}</p>
          )}
        </div>

        <div className="multi-predict-groups">
          <PredictTableGroup
            title="Chainlink（3 方式）"
            className="chainlink"
            entries={chainlinkEntries}
            windowStart={windowStart}
            windowEnd={windowEnd}
            openPrice={openPrice}
            showWindowOpen
          />
          <PredictTableGroup
            title="Chainlink × Kronos（3 融合）"
            className="hybrid"
            entries={hybridEntries}
            windowStart={windowStart}
            windowEnd={windowEnd}
            openPrice={openPrice}
          />
        </div>
      </div>
    </div>
  );
}
