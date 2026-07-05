import { useEffect, useMemo, useState } from "react";
import { useDashboard } from "./useDashboard";
import { useCountdown } from "./useCountdown";
import { PredictHistoryPanel } from "./PredictHistoryPanel";
import { Modal } from "./Modal";
import { VirtualTestPanel } from "./VirtualTestPanel";
import { WalletModal } from "./WalletModal";
import { WalletAccountBar } from "./WalletAccountBar";
import { PositionsPanel } from "./PositionsPanel";
import { TpSlPanel } from "./TpSlPanel";
import { useWallet } from "./useWallet";
import { useWalletAccount } from "./useWalletAccount";
import { useTpSl } from "./useTpSl";
import { useVirtualTrade } from "./useVirtualTrade";
import { useMultiPredict } from "./useMultiPredict";
import { MultiPredictSummary } from "./MultiPredictSummary";
import { filterMainPredictHistory } from "./predictHistoryMethods";
import { clearPredictHistory } from "./predictHistoryApi";
import { useAutoTpSlOrder } from "./useAutoTpSlOrder";

function fmt(v: string | null | undefined, digits = 4) {
  if (!v) return "—";
  const n = Number(v);
  return Number.isFinite(n) ? n.toFixed(digits) : v;
}

function fmtPct(v: string | null | undefined) {
  if (!v) return "—";
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return `${(n * 100).toFixed(1)}%`;
}

function fmtCents(v: string | null | undefined) {
  if (!v) return "—";
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return `${(n * 100).toFixed(1)}¢`;
}

function fmtUsd(v: string | number | null | undefined) {
  if (!v) return "—";
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return `$${n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function statusLabel(status: string) {
  switch (status) {
    case "running":
      return "运行中";
    case "stopping":
      return "停止中";
    case "starting":
      return "启动中";
    case "connecting":
      return "连接中";
    default:
      return status;
  }
}

export default function App() {
  const { data, connected, apiError } = useDashboard();
  const countdown = useCountdown(data.window_end_at);
  const wallet = useWallet();
  const walletAccount = useWalletAccount(wallet.status.connected);
  const tpSl = useTpSl(wallet.status.connected);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyClearing, setHistoryClearing] = useState(false);
  const [walletOpen, setWalletOpen] = useState(false);
  const [tpSlOpen, setTpSlOpen] = useState(false);
  const [positionsOpen, setPositionsOpen] = useState(false);
  const [virtualOpen, setVirtualOpen] = useState(false);

  const windowStart =
    data.window_end_at != null ? data.window_end_at - 300 : null;

  const multiPredict = useMultiPredict({
    windowEnd: data.window_end_at,
    openPrice: data.btc_open_price,
    windowStart,
  });

  const mainPredictHistory = useMemo(
    () => filterMainPredictHistory(data.prediction_history ?? []),
    [data.prediction_history],
  );
  const historyCount = mainPredictHistory.length;

  const chainlinkLinear =
    multiPredict.chainlinkEntries.find((e) => e.id === "linear")?.result ?? null;
  const chainlinkRevert =
    multiPredict.chainlinkEntries.find((e) => e.id === "revert")?.result ?? null;

  const virtual = useVirtualTrade({
    windowEnd: data.window_end_at,
    windowStart,
    openPrice: data.btc_open_price,
    upPrice: data.up_price,
    downPrice: data.down_price,
    kronos: multiPredict.kronos,
    chainlink: chainlinkRevert,
    predictionHistory: mainPredictHistory,
  });

  const positionCount = walletAccount.account?.positions.length ?? 0;
  const marketPrices = { up: data.up_price, down: data.down_price };
  const currentTokens = {
    upTokenId: data.token_id,
    downTokenId: data.down_token_id,
  };

  async function handleClearPredictHistory() {
    if (historyClearing) return;
    if (!window.confirm("确定清空全部预测历史？")) return;
    setHistoryClearing(true);
    try {
      await clearPredictHistory();
    } finally {
      setHistoryClearing(false);
    }
  }

  useEffect(() => {
    if (wallet.feedback?.kind === "ok" || walletAccount.message) {
      void walletAccount.refresh();
    }
  }, [wallet.feedback, walletAccount.message, walletAccount.refresh]);

  useAutoTpSlOrder({
    enabled: tpSl.tpsl.auto_order_enabled,
    minCents: tpSl.tpsl.auto_order_min_cents,
    maxCents: tpSl.tpsl.auto_order_max_cents,
    walletConnected: wallet.status.connected,
    windowEnd: data.window_end_at,
    openPrice: data.btc_open_price,
    direction: multiPredict.conclusion.direction,
    predictLoading: multiPredict.loading,
    predictTotal: multiPredict.conclusion.total,
    upPrice: data.up_price,
    downPrice: data.down_price,
    trade: wallet.trade,
    trading: wallet.trading,
    notify: wallet.notify,
  });

  return (
    <div className="app">
      <header className="header">
        <div className="header-top-actions">
          <div className="header-top-buttons">
            <a href="/negrisk" className="header-tool-btn">
              NegRisk 筛选
            </a>
            <button
              type="button"
              className="header-tool-btn"
              onClick={() => setHistoryOpen(true)}
            >
              预测历史
              {historyCount > 0 && (
                <span className="header-tool-badge">{historyCount}</span>
              )}
            </button>
            <button
              type="button"
              className="header-tool-btn"
              onClick={() => setPositionsOpen(true)}
              disabled={!wallet.status.connected}
            >
              持仓
              {positionCount > 0 && (
                <span className="header-tool-badge">{positionCount}</span>
              )}
            </button>
            <button
              type="button"
              className="header-tool-btn"
              onClick={() => setTpSlOpen(true)}
            >
              止盈止损
              {wallet.status.open_positions
                ? ` (${wallet.status.open_positions})`
                : ""}
            </button>
            <button
              type="button"
              className="header-wallet-btn"
              onClick={() => setWalletOpen(true)}
            >
              {wallet.status.connected ? "钱包已连接" : "钱包链接"}
            </button>
            {wallet.status.connected && walletAccount.account && (
              <WalletAccountBar
                account={walletAccount.account}
                loading={walletAccount.loading}
                variant="balance"
                marketPrices={marketPrices}
                currentTokens={currentTokens}
              />
            )}
          </div>
          {wallet.status.connected && walletAccount.account && (
            <WalletAccountBar
              account={walletAccount.account}
              loading={walletAccount.loading}
              variant="orders"
              onOpenPositions={() => setPositionsOpen(true)}
              marketPrices={marketPrices}
              currentTokens={currentTokens}
            />
          )}
        </div>
        <div className="title-block">
          <h1>预测 做市监控</h1>
          <p>
            {data.market_title ?? "实时盘口 · 报价 · 库存 · 成交事件"}
          </p>
          {data.market_slug && (
            <p className="market-link">
              <a
                href={`https://polymarket.com/event/${data.market_slug}`}
                target="_blank"
                rel="noreferrer"
              >
                查看市场 →
              </a>
            </p>
          )}
          <div className="header-bar">
            <div className="header-status-row">
              <button
                type="button"
                className={`header-virtual-btn${virtual.state.enabled ? " active" : ""}`}
                onClick={() => setVirtualOpen(true)}
              >
                虚拟测试
                {virtual.state.enabled && (
                  <span className="header-virtual-balance">
                    {fmtUsd(virtual.state.balance)}
                  </span>
                )}
              </button>
              <div className="status-pill">
                <span className={`dot ${connected ? "live" : ""}`} />
                {apiError
                  ? apiError
                  : connected
                    ? `WS 已连接 · ${statusLabel(data.status)}`
                    : `重连中… · ${statusLabel(data.status)}`}
              </div>
              <div className={`countdown-pill${countdown.urgent ? " urgent" : ""}`}>
                <span className="countdown-label">窗口倒计时</span>
                <span className="countdown-value">{countdown.label}</span>
              </div>
            </div>
          </div>
        </div>
      </header>

      {wallet.feedback && (
        <div
          className={`wallet-banner ${wallet.feedback.kind === "ok" ? "ok" : "err"}`}
        >
          <span>{wallet.feedback.text}</span>
          <button type="button" onClick={wallet.clearFeedback}>
            ×
          </button>
        </div>
      )}

      <section className="grid">
        <div className="metrics-row span-12">
          <div className="card metric-card">
            <h2>涨 (BTC ↑)</h2>
            <div className="metric">{fmtPct(data.up_price)}</div>
            <div className="metric-label">
              官网 · {fmtCents(data.up_price)}
            </div>
            {wallet.status.connected && (
              <button
                type="button"
                className="metric-buy-btn up"
                disabled={wallet.trading !== null}
                onClick={() => void wallet.trade("up")}
              >
                {wallet.trading === "up"
                  ? "下单中…"
                  : `买入 Up · $${Number(wallet.tradeAmount || 0).toFixed(2)}`}
              </button>
            )}
          </div>
          <div className="card metric-card">
            <h2>跌 (BTC ↓)</h2>
            <div className="metric down">{fmtPct(data.down_price)}</div>
            <div className="metric-label">
              官网 · {fmtCents(data.down_price)}
            </div>
            {wallet.status.connected && (
              <button
                type="button"
                className="metric-buy-btn down"
                disabled={wallet.trading !== null}
                onClick={() => void wallet.trade("down")}
              >
                {wallet.trading === "down"
                  ? "下单中…"
                  : `买入 Down · $${Number(wallet.tradeAmount || 0).toFixed(2)}`}
              </button>
            )}
          </div>
          <div className="card metric-card">
            <h2>本轮开始价</h2>
            <div className="metric target">{fmtUsd(data.btc_open_price)}</div>
            <div className="metric-label">预测开盘价</div>
          </div>
          <div className="card metric-card">
            <h2>Chainlink 预测</h2>
            <div
              className={`metric${chainlinkLinear ? (chainlinkLinear.diff >= 0 ? "" : " down") : ""}`}
            >
              {chainlinkLinear
                ? fmtUsd(chainlinkLinear.predicted_close)
                : multiPredict.loading
                  ? "计算中…"
                  : "—"}
            </div>
            <div className="metric-label">
              {chainlinkLinear
                ? chainlinkLinear.model_label
                : multiPredict.loading
                  ? "自动预测中"
                  : "等待开始价"}
            </div>
          </div>
        </div>

        <MultiPredictSummary
          loading={multiPredict.loading}
          chainlinkEntries={multiPredict.chainlinkEntries}
          hybridEntries={multiPredict.hybridEntries}
          conclusion={multiPredict.conclusion}
          openPrice={data.btc_open_price}
          windowStart={windowStart}
          windowEnd={data.window_end_at}
          marketTitle={data.market_title}
          onRePredict={multiPredict.rePredict}
        />

        {data.deposit_wallet !== "watch-mode" && (
          <>
            <div className="card span-3">
              <h2>库存</h2>
              <div className="metric">{fmt(data.inventory, 2)}</div>
              <div className="metric-label">净持仓 (tokens)</div>
            </div>
            <div className="card span-3">
              <h2>报价次数</h2>
              <div className="metric">{data.quote_count}</div>
              <div className="metric-label">重新报价轮次</div>
            </div>
            <div className="card span-3">
              <h2>成交次数</h2>
              <div className="metric">{data.fill_count}</div>
              <div className="metric-label">成交事件数</div>
            </div>
          </>
        )}

      </section>

      <Modal
        open={virtualOpen}
        onClose={() => setVirtualOpen(false)}
        title="虚拟测试"
      >
        <VirtualTestPanel
          state={virtual.state}
          onPatch={virtual.patchConfig}
          onReset={virtual.resetAccount}
          lastAction={virtual.lastAction}
          lastError={virtual.lastError}
        />
      </Modal>

      <Modal
        open={positionsOpen}
        onClose={() => {
          setPositionsOpen(false);
          walletAccount.clearFeedback();
        }}
        title="持仓"
      >
        <PositionsPanel
          walletAccount={walletAccount}
          marketPrices={marketPrices}
          currentTokens={currentTokens}
        />
      </Modal>

      <Modal
        open={tpSlOpen}
        onClose={() => setTpSlOpen(false)}
        title="止盈止损策略"
      >
        <TpSlPanel tpSl={tpSl} />
      </Modal>

      <Modal
        open={walletOpen}
        onClose={() => setWalletOpen(false)}
        title="钱包链接"
      >
        <WalletModal open={walletOpen} wallet={wallet} />
      </Modal>

      <Modal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title="预测历史"
      >
        <PredictHistoryPanel
          embedded
          history={mainPredictHistory}
          currentWindowEnd={data.window_end_at}
          onClear={handleClearPredictHistory}
          clearing={historyClearing}
        />
      </Modal>
    </div>
  );
}
