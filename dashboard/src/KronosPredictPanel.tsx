import type { KronosPrediction } from "./kronosPredict";
import { KRONOS_MODELS, type KronosModelSize } from "./kronosModels";

function fmtUsd(v: number | string | null | undefined) {
  if (v == null) return "—";
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return "—";
  return `$${n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function KronosPredictPanel({
  loading,
  result,
  error,
  modelSize,
  onModelSizeChange,
  predictedThisRound,
}: {
  loading: boolean;
  result: KronosPrediction | null;
  error: string | null;
  modelSize: KronosModelSize;
  onModelSizeChange: (size: KronosModelSize) => void;
  predictedThisRound: boolean;
}) {
  const selected = KRONOS_MODELS.find((m) => m.id === modelSize);

  return (
    <div className="card span-6 predict-panel">
      <div className="predict-header">
        <div>
          <h2>Kronos 窗口结束价预测</h2>
          <p className="predict-desc">
            基于{" "}
            <a
              href="https://github.com/shiyu-coder/Kronos"
              target="_blank"
              rel="noreferrer"
            >
              shiyu-coder/Kronos
            </a>
            ，使用 Binance BTC/USDT 1 分钟 K 线预测窗口结束时的 BTC 价格
          </p>
        </div>
        <div className="predict-actions">
          <label className="predict-select-wrap">
            <span className="predict-select-label">预测模型</span>
            <select
              className="predict-select"
              value={modelSize}
              onChange={(e) =>
                onModelSizeChange(e.target.value as KronosModelSize)
              }
              disabled={loading}
            >
              {KRONOS_MODELS.map((m) => (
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
            <div className="predict-metric">
              <span className="label">使用模型</span>
              <span className="value small-text">
                {result.model_label || selected?.label}
              </span>
            </div>
            <div className="predict-metric">
              <span className="label">预测 K 线数</span>
              <span className="value">{result.pred_len} 根 1m</span>
            </div>
          </div>

          <div className="predict-meta">
            <span>设备: {result.device}</span>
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
          每局开始价就绪后自动预测一次；切换模型会立即用新模型重新预测。首次使用某模型需下载权重，可能需 1–3 分钟
        </div>
      )}
    </div>
  );
}
