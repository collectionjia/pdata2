import type { VirtualState } from "./virtualTradeStore";
import type { VirtualCondition } from "./virtualTradeStore";

function fmtUsd(v: number) {
  return `$${v.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtTime(iso: string) {
  return new Date(iso).toLocaleString("zh-CN", { hour12: false });
}

function fmtUnix(unix: number) {
  return new Date(unix * 1000).toLocaleString("zh-CN", { hour12: false });
}

export function VirtualTestPanel({
  state,
  onPatch,
  onReset,
  lastAction,
  lastError,
}: {
  state: VirtualState;
  onPatch: (
    patch: Partial<
      Pick<
        VirtualState,
        "enabled" | "initial_balance" | "bet_amount" | "condition"
      >
    >,
  ) => void;
  onReset: (initialBalance?: number) => void;
  lastAction: string | null;
  lastError: string | null;
}) {
  const pendingOrders = state.orders.filter((o) => !o.settled);

  return (
    <div className="virtual-test-panel">
      <div className="virtual-summary">
        <div className="virtual-stat">
          <span className="label">当前余额</span>
          <span className="value">{fmtUsd(state.balance)}</span>
        </div>
        <div className="virtual-stat">
          <span className="label">初始资金</span>
          <span className="value">{fmtUsd(state.initial_balance)}</span>
        </div>
        <div className="virtual-stat">
          <span className="label">累计盈亏</span>
          <span
            className={`value${state.balance - state.initial_balance >= 0 ? " up" : " down"}`}
          >
            {state.balance - state.initial_balance >= 0 ? "+" : ""}
            {fmtUsd(state.balance - state.initial_balance)}
          </span>
        </div>
        <div className="virtual-stat">
          <span className="label">待结算</span>
          <span className="value">{pendingOrders.length} 笔</span>
        </div>
      </div>

      <label className="virtual-toggle">
        <input
          type="checkbox"
          checked={state.enabled}
          onChange={(e) => onPatch({ enabled: e.target.checked })}
        />
        <span>启用虚拟测试（满足条件自动下单）</span>
      </label>

      <div className="virtual-form-grid">
        <label className="wallet-field">
          <span>初始资金 (USD)</span>
          <input
            type="number"
            min="1"
            step="1"
            value={state.initial_balance}
            onChange={(e) =>
              onPatch({ initial_balance: Number(e.target.value) || 0 })
            }
          />
        </label>
        <label className="wallet-field">
          <span>每局下单金额 (USD)</span>
          <input
            type="number"
            min="0.01"
            step="0.01"
            value={state.bet_amount}
            onChange={(e) =>
              onPatch({ bet_amount: Number(e.target.value) || 0 })
            }
          />
        </label>
        <label className="wallet-field">
          <span>自动下单条件</span>
          <select
            className="predict-select"
            value={state.condition}
            onChange={(e) =>
              onPatch({ condition: e.target.value as VirtualCondition })
            }
          >
            <option value="revert">均值回归（Chainlink revert，默认）</option>
            <option value="both">Kronos 与 Chainlink 方向一致</option>
            <option value="kronos">仅跟随 Kronos</option>
            <option value="chainlink">仅跟随 Chainlink（面板所选算法）</option>
          </select>
        </label>
      </div>

      <div className="virtual-actions-row">
        <button
          type="button"
          className="wallet-btn primary"
          onClick={() => onReset(state.initial_balance)}
        >
          重置账户与记录
        </button>
      </div>

      {lastAction && <div className="wallet-message ok">{lastAction}</div>}
      {lastError && <div className="wallet-message err">{lastError}</div>}

      <div className="virtual-section">
        <h3>下单历史</h3>
        {pendingOrders.length === 0 ? (
          <div className="empty">暂无待结算下单</div>
        ) : (
          <div className="history-table-wrap">
            <table className="history-table virtual-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>窗口</th>
                  <th>方向</th>
                  <th>买入价</th>
                  <th>金额</th>
                  <th>Token</th>
                  <th>Kronos</th>
                  <th>Chainlink</th>
                  <th>均值回归</th>
                </tr>
              </thead>
              <tbody>
                {pendingOrders.map((o) => (
                  <tr key={o.id}>
                    <td>{fmtTime(o.created_at)}</td>
                    <td>{fmtUnix(o.window_end_at)}</td>
                    <td className={o.side === "up" ? "up" : "down"}>
                      {o.direction_cn}
                    </td>
                    <td>{(o.entry_price * 100).toFixed(1)}¢</td>
                    <td>{fmtUsd(o.bet_amount)}</td>
                    <td>{o.tokens.toFixed(2)}</td>
                    <td>{o.kronos_direction ?? "—"}</td>
                    <td>{o.chainlink_direction ?? "—"}</td>
                    <td>{o.revert_direction ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="virtual-section">
        <h3>已结算</h3>
        {state.settlements.length === 0 ? (
          <div className="empty">暂无已结算记录</div>
        ) : (
          <div className="history-table-wrap">
            <table className="history-table virtual-table">
              <thead>
                <tr>
                  <th>结算时间</th>
                  <th>窗口</th>
                  <th>方向</th>
                  <th>买入价</th>
                  <th>开始价</th>
                  <th>实际结束价</th>
                  <th>实际</th>
                  <th>命中</th>
                  <th>盈亏</th>
                  <th>余额</th>
                </tr>
              </thead>
              <tbody>
                {state.settlements.map((s) => (
                  <tr key={s.id}>
                    <td>{fmtTime(s.settled_at)}</td>
                    <td>{fmtUnix(s.window_end_at)}</td>
                    <td className={s.side === "up" ? "up" : "down"}>
                      {s.side === "up" ? "Up" : "Down"}
                    </td>
                    <td>
                      {Number.isFinite(s.entry_price)
                        ? `${(s.entry_price * 100).toFixed(1)}¢`
                        : "—"}
                    </td>
                    <td>{fmtUsd(s.open_price)}</td>
                    <td>{fmtUsd(s.actual_close)}</td>
                    <td className={s.actual_direction === "up" ? "up" : "down"}>
                      {s.actual_direction === "up" ? "涨" : "跌"}
                    </td>
                    <td className={s.hit ? "hit-yes" : "hit-no"}>
                      {s.hit ? "命中" : "未中"}
                    </td>
                    <td className={s.pnl >= 0 ? "up" : "down"}>
                      {s.pnl >= 0 ? "+" : ""}
                      {fmtUsd(s.pnl)}
                    </td>
                    <td>{fmtUsd(s.balance_after)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="wallet-hint">
        默认以 Chainlink 均值回归（向本轮开始价回归）作为虚拟下单方向；每局满足条件后自动执行一次。
        窗口结束后根据预测历史的实际结束价 (closePrice) 结算，命中时 token 按 $1 兑付，未中则损失本金。
      </p>
    </div>
  );
}
