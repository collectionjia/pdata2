import { useEffect, useRef, useState } from "react";
import {
  disconnectWallet,
  deriveWalletApiCredentials,
  testWalletConnection,
} from "./walletApi";
import {
  loadWalletFormPrefs,
  saveWalletFormPrefs,
} from "./walletPrefsStore";
import type { WalletController } from "./useWallet";

function isEthAddress(v: string) {
  return /^0x[a-fA-F0-9]{40}$/.test(v.trim());
}

function isPrivateKey(v: string) {
  const s = v.trim();
  return /^(0x)?[a-fA-F0-9]{64}$/.test(s);
}

export function WalletModal({
  open,
  wallet,
}: {
  open: boolean;
  wallet: WalletController;
}) {
  const prefs = loadWalletFormPrefs();
  const [privateKey, setPrivateKey] = useState("");
  const [depositWallet, setDepositWallet] = useState(prefs.depositWallet);
  const [apiKey, setApiKey] = useState(prefs.apiKey);
  const [apiSecret, setApiSecret] = useState(prefs.apiSecret);
  const [apiPassphrase, setApiPassphrase] = useState(prefs.apiPassphrase);
  const [testing, setTesting] = useState(false);
  const [fetchingApi, setFetchingApi] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lastDerivedRef = useRef("");

  const connected = wallet.status.connected;

  useEffect(() => {
    if (!open) return;
    setMessage(null);
    setError(null);
    lastDerivedRef.current = "";
    void wallet.refreshStatus();
  }, [open, wallet.refreshStatus]);

  useEffect(() => {
    if (!open) return;

    const pk = privateKey.trim();
    const dw = depositWallet.trim();
    if (!isPrivateKey(pk) || !isEthAddress(dw)) return;

    const cacheKey = `${pk}|${dw}`;
    if (lastDerivedRef.current === cacheKey) return;

    const timer = setTimeout(() => {
      setFetchingApi(true);
      setError(null);
      void deriveWalletApiCredentials({
        private_key: pk.startsWith("0x") ? pk : `0x${pk}`,
        deposit_wallet: dw,
      })
        .then((result) => {
          if (!result.ok) {
            setError(result.error ?? "获取 API 凭证失败");
            return;
          }
          const nextKey = result.api_key ?? "";
          const nextSecret = result.api_secret ?? "";
          const nextPass = result.api_passphrase ?? "";
          setApiKey(nextKey);
          setApiSecret(nextSecret);
          setApiPassphrase(nextPass);
          saveWalletFormPrefs({
            depositWallet: dw,
            apiKey: nextKey,
            apiSecret: nextSecret,
            apiPassphrase: nextPass,
            tradeAmount: wallet.tradeAmount,
          });
          lastDerivedRef.current = cacheKey;
          setMessage(
            result.signer_address
              ? `已自动获取 API 凭证 · 签名地址 ${result.signer_address}`
              : "已自动获取 API 凭证",
          );
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : "获取 API 凭证失败");
        })
        .finally(() => {
          setFetchingApi(false);
        });
    }, 500);

    return () => clearTimeout(timer);
  }, [open, privateKey, depositWallet, wallet.tradeAmount]);

  async function handleTest() {
    setTesting(true);
    setError(null);
    setMessage(null);
    saveWalletFormPrefs({
      depositWallet,
      apiKey,
      apiSecret,
      apiPassphrase,
      tradeAmount: wallet.tradeAmount,
    });

    try {
      const result = await testWalletConnection({
        private_key: privateKey.trim(),
        deposit_wallet: depositWallet.trim(),
        api_key: apiKey.trim() || undefined,
        api_secret: apiSecret.trim() || undefined,
        api_passphrase: apiPassphrase.trim() || undefined,
      });
      if (result.ok) {
        await wallet.refreshStatus();
        setMessage("连接成功，已持久保存；可在涨/跌卡片下单");
        setPrivateKey("");
      } else {
        setError(result.error ?? "连接失败");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "连接失败");
    } finally {
      setTesting(false);
    }
  }

  async function handleDisconnect() {
    try {
      await disconnectWallet();
      await wallet.refreshStatus();
      setMessage("已断开钱包");
    } catch (err) {
      setError(err instanceof Error ? err.message : "断开失败");
    }
  }

  if (!open) return null;

  return (
    <div className="wallet-modal">
      <p className="wallet-hint">
        私钥是 Polymarket 控制的签名密钥（EOA），代理钱包地址是 polymarket.com
        个人资料里的充值地址，两者通常不同。填写后自动派生 API 凭证；连接成功后在主页涨/跌卡片中下单。
      </p>

      <div className="wallet-form">
        <label className="wallet-field">
          <span>私钥 (POLYMARKET_PRIVATE_KEY)</span>
          <input
            type="password"
            value={privateKey}
            onChange={(e) => {
              lastDerivedRef.current = "";
              setPrivateKey(e.target.value);
            }}
            placeholder="0x…"
            autoComplete="off"
          />
        </label>
        <label className="wallet-field">
          <span>代理钱包地址 (DEPOSIT_WALLET_ADDRESS)</span>
          <input
            type="text"
            value={depositWallet}
            onChange={(e) => {
              lastDerivedRef.current = "";
              setDepositWallet(e.target.value);
            }}
            placeholder="0x…"
            autoComplete="off"
          />
        </label>
        <label className="wallet-field">
          <span>单次下单金额 (USD)</span>
          <input
            type="number"
            min="1"
            step="0.01"
            value={wallet.tradeAmount}
            onChange={(e) => wallet.setTradeAmount(e.target.value)}
          />
          <span className="wallet-field-hint">市价买单最低 $1；高价侧可能实际成交略高于此金额</span>
        </label>
        <div className="wallet-advanced open">
          <div className="wallet-advanced-head">
            <span>API 凭证</span>
            {fetchingApi && <span className="wallet-api-status">自动获取中…</span>}
          </div>
          <label className="wallet-field">
            <span>API Key</span>
            <input
              type="text"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="填写私钥和地址后自动获取"
              autoComplete="off"
              readOnly={fetchingApi}
            />
          </label>
          <label className="wallet-field">
            <span>API Secret</span>
            <input
              type="password"
              value={apiSecret}
              onChange={(e) => setApiSecret(e.target.value)}
              placeholder="填写私钥和地址后自动获取"
              autoComplete="off"
              readOnly={fetchingApi}
            />
          </label>
          <label className="wallet-field">
            <span>API Passphrase</span>
            <input
              type="password"
              value={apiPassphrase}
              onChange={(e) => setApiPassphrase(e.target.value)}
              placeholder="填写私钥和地址后自动获取"
              autoComplete="off"
              readOnly={fetchingApi}
            />
          </label>
        </div>
      </div>

      <div className="wallet-actions-row">
        <button
          type="button"
          className="wallet-btn primary"
          onClick={() => void handleTest()}
          disabled={
            testing ||
            fetchingApi ||
            !privateKey.trim() ||
            !depositWallet.trim()
          }
        >
          {testing ? "测试中…" : "测试连接"}
        </button>
        {connected && (
          <button
            type="button"
            className="wallet-btn"
            onClick={() => void handleDisconnect()}
          >
            断开
          </button>
        )}
      </div>

      {connected && wallet.status.deposit_wallet && (
        <div className="wallet-connected">
          <div>已连接: {wallet.status.deposit_wallet}</div>
          {wallet.status.persistent && (
            <div className="wallet-sub">已持久保存，重启 bot 后自动恢复</div>
          )}
          {wallet.status.signer_address && (
            <div className="wallet-sub">签名地址: {wallet.status.signer_address}</div>
          )}
        </div>
      )}

      {connected && (
        <div className="wallet-message ok">
          钱包保持连接中，可直接在涨/跌卡片下单，无需重复输入私钥。
        </div>
      )}

      {message && <div className="wallet-message ok">{message}</div>}
      {error && <div className="wallet-message err">{error}</div>}
    </div>
  );
}
