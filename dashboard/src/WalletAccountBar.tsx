import type { WalletAccount } from "./walletAccountApi";
import {
  type CurrentMarketTokens,
  type MarketPrices,
  pricePairLabel,
  resolveMarketPrice,
} from "./walletPrices";

function fmtUsd(v: string | number | null | undefined) {
  if (v == null || v === "") return "—";
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  return `$${n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function remainingSize(size: string, matched: string) {
  const total = Number(size);
  const filled = Number(matched);
  if (!Number.isFinite(total)) return size;
  const left = total - (Number.isFinite(filled) ? filled : 0);
  return left > 0 ? left.toFixed(2) : "0";
}

function isLiveOrder(status: string) {
  return status.toLowerCase().includes("live");
}

export function WalletAccountBar({
  account,
  loading,
  variant = "all",
  onOpenPositions,
  marketPrices,
  currentTokens,
}: {
  account: WalletAccount;
  loading?: boolean;
  variant?: "all" | "balance" | "orders";
  onOpenPositions?: () => void;
  marketPrices: MarketPrices;
  currentTokens: CurrentMarketTokens;
}) {
  const liveOrders = account.orders.filter((o) => isLiveOrder(o.status));
  const positions = account.positions;
  const showBalance = variant === "all" || variant === "balance";
  const showOrders = variant === "all" || variant === "orders";

  return (
    <div
      className={`header-wallet-account${variant === "balance" ? " inline-balance" : ""}${variant === "orders" ? " orders-only" : ""}`}
    >
      {showBalance && (
        <div className="header-wallet-balance">
          <span className="header-wallet-label">余额</span>
          <span className="header-wallet-value">
            {loading && account.balance == null ? "…" : fmtUsd(account.balance)}
          </span>
        </div>
      )}
      {showOrders && (liveOrders.length > 0 || positions.length > 0) && (
        <div className="header-wallet-orders">
          {liveOrders.map((o) => {
            const side = o.outcome || o.side;
            const { buyLabel, marketLabel } = pricePairLabel(
              o.price,
              resolveMarketPrice(side, o.market_price, marketPrices),
            );
            return (
              <span key={o.id} className="header-wallet-order-chip">
                挂单 {o.side} {o.outcome} · 买 {buyLabel} · 现 {marketLabel} ×{" "}
                {remainingSize(o.size, o.size_matched)}
              </span>
            );
          })}
          {positions.map((p) => {
            const { buyLabel, marketLabel } = pricePairLabel(
              p.entry_price,
              resolveMarketPrice(p.side, p.market_price, marketPrices, {
                tokenId: p.token_id,
                current: currentTokens,
              }),
            );
            const historical = !(
              p.token_id === currentTokens.upTokenId ||
              p.token_id === currentTokens.downTokenId
            );
            return (
              <button
                key={`${p.token_id}-${p.side}`}
                type="button"
                className={`header-wallet-order-chip position clickable${historical ? " historical" : ""}`}
                onClick={() => onOpenPositions?.()}
              >
                持仓 {p.side}
                {historical ? "·历史" : ""} × {Number(p.size).toFixed(2)} · 买 {buyLabel} · 现{" "}
                {marketLabel}
              </button>
            );
          })}
        </div>
      )}
      {showOrders && liveOrders.length === 0 && positions.length === 0 && (
        <div className="header-wallet-empty">无挂单 / 持仓</div>
      )}
    </div>
  );
}
