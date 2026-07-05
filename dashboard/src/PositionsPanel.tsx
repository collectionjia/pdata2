import type { useWalletAccount } from "./useWalletAccount";
import type { WalletPositionView } from "./walletAccountApi";
import {
  fmtCents,
  type CurrentMarketTokens,
  type MarketPrices,
  resolveMarketPrice,
} from "./walletPrices";

type WalletAccountHook = ReturnType<typeof useWalletAccount>;

function fmtUsd(v: string | number | null | undefined) {
  if (v == null || v === "") return "—";
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  return `$${n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function sideKey(side: string): "up" | "down" {
  return side.toLowerCase().includes("down") ? "down" : "up";
}

function pnlClass(entry: string | null | undefined, market: string | null | undefined) {
  const e = Number(entry);
  const m = Number(market);
  if (!Number.isFinite(e) || !Number.isFinite(m)) return "";
  if (m > e) return " up";
  if (m < e) return " down";
  return "";
}

function PositionRow({
  position,
  walletAccount,
  marketPrices,
  currentTokens,
}: {
  position: WalletPositionView;
  walletAccount: WalletAccountHook;
  marketPrices: MarketPrices;
  currentTokens: CurrentMarketTokens;
}) {
  const side = sideKey(position.side);
  const sellKey = `${position.token_id}-all`;
  const selling = walletAccount.selling === sellKey;
  const market = resolveMarketPrice(
    position.side,
    position.market_price,
    marketPrices,
    { tokenId: position.token_id, current: currentTokens },
  );
  const isHistorical = !(
    position.token_id === currentTokens.upTokenId ||
    position.token_id === currentTokens.downTokenId
  );

  return (
    <tr className={isHistorical ? "historical-position" : undefined}>
      <td className={side}>
        {position.side}
        {isHistorical && <span className="history-badge">历史</span>}
      </td>
      <td>{Number(position.size).toFixed(2)}</td>
      <td>{fmtCents(position.entry_price ?? null)}</td>
      <td className={pnlClass(position.entry_price, market)}>
        {fmtCents(market)}
      </td>
      <td>{fmtCents(position.bid_price ?? null)}</td>
      <td>{fmtUsd(position.value_usd)}</td>
      <td>
        <button
          type="button"
          className={`wallet-btn ${side}`}
          disabled={walletAccount.selling !== null}
          onClick={() => void walletAccount.sell(side, undefined, position.token_id)}
        >
          {selling ? "卖出中…" : "全部卖出"}
        </button>
      </td>
    </tr>
  );
}

export function PositionsPanel({
  walletAccount,
  marketPrices,
  currentTokens,
}: {
  walletAccount: WalletAccountHook;
  marketPrices: MarketPrices;
  currentTokens: CurrentMarketTokens;
}) {
  const positions = walletAccount.account?.positions ?? [];
  const orders =
    walletAccount.account?.orders.filter((o) =>
      o.status.toLowerCase().includes("live"),
    ) ?? [];

  return (
    <div className="positions-panel">
      <p className="wallet-hint">
        买入价为下单时的首页官网价格，不会变动；现价为首页涨/跌卡片价格，实时刷新；买一价为卖出参考价。不足 5 张时自动按现价市价卖出。
      </p>

      {walletAccount.message && (
        <div className="wallet-message ok">{walletAccount.message}</div>
      )}
      {walletAccount.error && (
        <div className="wallet-message err">{walletAccount.error}</div>
      )}

      {walletAccount.loading && positions.length === 0 && orders.length === 0 ? (
        <div className="empty">加载中…</div>
      ) : positions.length === 0 && orders.length === 0 ? (
        <div className="empty">暂无挂单 / 持仓</div>
      ) : (
        <>
          {orders.length > 0 && (
            <div className="virtual-section">
              <h3>挂单</h3>
              <div className="history-table-wrap">
                <table className="history-table virtual-table">
                  <thead>
                    <tr>
                      <th>方向</th>
                      <th>Outcome</th>
                      <th>买入价</th>
                      <th>现价</th>
                      <th>剩余</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.map((o) => {
                      const left =
                        Number(o.size) - (Number(o.size_matched) || 0);
                      const side = o.outcome || o.side;
                      return (
                        <tr key={o.id}>
                          <td>{o.side}</td>
                          <td>{o.outcome}</td>
                          <td>{fmtCents(o.price)}</td>
                          <td>
                            {fmtCents(
                              resolveMarketPrice(side, o.market_price, marketPrices),
                            )}
                          </td>
                          <td>{left > 0 ? left.toFixed(2) : "0"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {positions.length > 0 && (
            <div className="virtual-section">
              <h3>持仓</h3>
              <div className="history-table-wrap">
                <table className="history-table virtual-table">
                  <thead>
                    <tr>
                      <th>方向</th>
                      <th>数量</th>
                      <th>买入价</th>
                      <th>现价</th>
                      <th>买一价</th>
                      <th>估值</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {positions.map((p) => (
                      <PositionRow
                        key={p.token_id}
                        position={p}
                        walletAccount={walletAccount}
                        marketPrices={marketPrices}
                        currentTokens={currentTokens}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
