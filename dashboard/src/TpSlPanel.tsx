import { useEffect, useState } from "react";
import type { TpSlSettings } from "./tpSlApi";
import type { useTpSl } from "./useTpSl";

function fmtTime(iso: string) {
  return new Date(iso).toLocaleString("zh-CN", { hour12: false });
}

function fmtCents(v: string) {
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return `${(n * 100).toFixed(1)}¢`;
}

type TpSlHook = ReturnType<typeof useTpSl>;

function useStateDraft(initial: TpSlSettings) {
  const [draft, setDraft] = useState(initial);
  useEffect(() => {
    setDraft(initial);
  }, [
    initial.enabled,
    initial.take_profit_cents,
    initial.stop_loss_cents,
    initial.auto_order_enabled,
    initial.auto_order_min_cents,
    initial.auto_order_max_cents,
  ]);
  return [draft, setDraft] as const;
}

export function TpSlPanel({ tpSl }: { tpSl: TpSlHook }) {
  const [draft, setDraft] = useStateDraft(tpSl.tpsl);

  function setState(patch: Partial<TpSlSettings>) {
    setDraft((prev) => ({ ...prev, ...patch }));
  }

  return (
    <div className="tpsl-panel">
      <p className="wallet-hint">
        买入成功后若策略已启用，将跟踪持仓并在达到止盈/止损价时自动挂限价卖单（使用当前买一价）。
        连接钱包后会持久保存，重启 bot 后自动恢复，无需重复链接。
      </p>

      <label className="virtual-toggle">
        <input
          type="checkbox"
          checked={draft.auto_order_enabled}
          onChange={(e) => setState({ auto_order_enabled: e.target.checked })}
        />
        <span>自动下单</span>
      </label>
      <p className="wallet-hint sub">
        每局综合预测完成后，若预测方向现价落在设定区间内（不含边界），则按钱包下单金额自动买入；否则本局跳过。
      </p>

      {draft.auto_order_enabled && (
        <div className="virtual-form-grid">
          <label className="wallet-field">
            <span>下单下限 (&gt; ¢)</span>
            <input
              type="number"
              min="1"
              max="99"
              step="1"
              value={draft.auto_order_min_cents}
              onChange={(e) =>
                setState({ auto_order_min_cents: Number(e.target.value) || 0 })
              }
            />
          </label>
          <label className="wallet-field">
            <span>下单上限 (&lt; ¢)</span>
            <input
              type="number"
              min="2"
              max="100"
              step="1"
              value={draft.auto_order_max_cents}
              onChange={(e) =>
                setState({ auto_order_max_cents: Number(e.target.value) || 0 })
              }
            />
          </label>
        </div>
      )}

      <label className="virtual-toggle">
        <input
          type="checkbox"
          checked={draft.enabled}
          onChange={(e) => setState({ enabled: e.target.checked })}
        />
        <span>启用止盈止损</span>
      </label>

      <div className="virtual-form-grid">
        <label className="wallet-field">
          <span>止盈 (+¢)</span>
          <input
            type="number"
            min="0.1"
            step="0.1"
            value={draft.take_profit_cents}
            onChange={(e) =>
              setState({ take_profit_cents: Number(e.target.value) || 0 })
            }
          />
        </label>
        <label className="wallet-field">
          <span>止损 (-¢)</span>
          <input
            type="number"
            min="0.1"
            step="0.1"
            value={draft.stop_loss_cents}
            onChange={(e) =>
              setState({ stop_loss_cents: Number(e.target.value) || 0 })
            }
          />
        </label>
      </div>

      <div className="virtual-actions-row">
        <button
          type="button"
          className="wallet-btn primary"
          disabled={tpSl.saving}
          onClick={() => void tpSl.save(draft)}
        >
          {tpSl.saving ? "保存中…" : "保存策略"}
        </button>
      </div>

      {tpSl.message && <div className="wallet-message ok">{tpSl.message}</div>}
      {tpSl.error && <div className="wallet-message err">{tpSl.error}</div>}

      <div className="virtual-section">
        <h3>跟踪持仓 {tpSl.loading ? "· 刷新中…" : ""}</h3>
        {tpSl.positions.length === 0 ? (
          <div className="empty">暂无待止盈止损持仓</div>
        ) : (
          <div className="history-table-wrap">
            <table className="history-table virtual-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>方向</th>
                  <th>买入价</th>
                  <th>数量</th>
                  <th>止盈价</th>
                  <th>止损价</th>
                </tr>
              </thead>
              <tbody>
                {tpSl.positions.map((p) => {
                  const entry = Number(p.entry_price);
                  const tp = entry + tpSl.tpsl.take_profit_cents / 100;
                  const sl = entry - tpSl.tpsl.stop_loss_cents / 100;
                  return (
                    <tr key={p.id}>
                      <td>{fmtTime(p.created_at)}</td>
                      <td className={p.side.toLowerCase() === "up" ? "up" : "down"}>
                        {p.side}
                      </td>
                      <td>{fmtCents(p.entry_price)}</td>
                      <td>{p.size}</td>
                      <td className="up">
                        {Number.isFinite(tp) ? fmtCents(String(tp)) : "—"}
                      </td>
                      <td className="down">
                        {Number.isFinite(sl) ? fmtCents(String(sl)) : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
