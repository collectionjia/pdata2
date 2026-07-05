import type { ChainlinkPrediction } from "./chainlinkPredict";
import { CHAINLINK_METHODS, type ChainlinkMethod } from "./chainlinkModels";

function fmtUsd(v: number | string | null | undefined) {
  if (v == null) return "—";
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return "—";
  return `$${n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function ChainlinkPredictPanel({
  loading,
  result,
  error,
  method,
  onMethodChange,
  predictedThisRound,
}: {
  loading: boolean;
  result: ChainlinkPrediction | null;
  error: string | null;
  method: ChainlinkMethod;
  onMethodChange: (m: ChainlinkMethod) => void;
  predictedThisRound: boolean;
}) {
  const selected = CHAINLINK_METHODS.find((m) => m.id === method);

  return (
    <div className="card span-6 predict-panel chainlink-panel">
      <div className="predict-header">
        <div>
          <h2>Chainlink 窗口结束价预测</h2>
          <p className="predict-desc">
            数据源{" "}
            <a
              href="https://data.chain.link/streams/btc-usd"
              target="_blank"
              rel="noreferrer"
            >
              Chainlink BTC/USD Data Stream
            </a>
            ，经预测 RTDS 实时订阅（与 5 分钟市场结算同源）
          </p>
        </div>
        <div className="predict-actions">
          <label className="predict-select-wrap">
            <span className="predict-select-label">预测方式</span>
            <select
              className="predict-select"
              value={method}
              onChange={(e) =>
                onMethodChange(e.target.value as ChainlinkMethod)
              }
              disabled={loading}
            >
              {CHAINLINK_METHODS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} — {m.desc}
                </option>
              ))}
            </select>
          </label>
          <span className="predict-auto-status">
            {loading
              ? "本局自动预测中…"
              : predictedThisRound
                ? "本局已预测"
                : "等待本局开始"}
          </span>
        </div>
      </div>

      {error && <div className="predict-error">{error}</div>}

      {result && (
        <div className="predict-result">
          <div className="predict-metrics">
            <div className="predict-metric">
              <span className="label">预测结束价</span>
              <span className="value">{fmtUsd(result.predicted_close)}</span>
            </div>
            <div className="predict-metric">
              <span className="label">Chainlink 现价</span>
              <span className="value target">
                {fmtUsd(result.current_price)}
              </span>
            </div>
            <div className="predict-metric">
              <span className="label">预测方向</span>
              <span
                className={`value direction ${result.direction === "Up" ? "up" : "down"}`}
              >
                {result.direction_cn}
              </span>
            </div>
            <div className="predict-metric">
              <span className="label">较开始价</span>
              <span
                className={`value ${result.diff >= 0 ? "up" : "down"}`}
              >
                {result.diff >= 0 ? "+" : ""}
                {fmtUsd(result.diff)}
              </span>
            </div>
          </div>

          <div className="predict-meta">
            <span>方式: {result.model_label || selected?.label}</span>
            {result.method_meta && <span>{result.method_meta}</span>}
            <span>样本: {result.lookback} 个 Chainlink tick</span>
            <span>
              生成于{" "}
              {new Date(result.generated_at).toLocaleString("zh-CN", {
                hour12: false,
              })}
            </span>
          </div>

          {result.path.length > 0 && (
            <div className="predict-path">
              <h3>预测路径</h3>
              <div className="path-list">
                {result.path.map((p) => (
                  <div key={p.time} className="path-item">
                    <span className="path-time">
                      {new Date(p.time).toLocaleTimeString("zh-CN", {
                        hour12: false,
                      })}
                    </span>
                    <span className="path-price">{fmtUsd(p.close)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {!result && !error && !loading && (
        <div className="predict-hint">
          每局开始价就绪后自动预测一次；切换预测方式会立即用新方式重新预测
        </div>
      )}
    </div>
  );
}
