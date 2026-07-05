const DEPOSIT_KEY = "pdata2_deposit_wallet";
const API_KEY = "pdata2_api_key";
const API_SECRET = "pdata2_api_secret";
const API_PASS = "pdata2_api_passphrase";
const TRADE_AMOUNT_KEY = "pdata2_trade_amount";

function read(key: string) {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function write(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function loadWalletFormPrefs() {
  return {
    depositWallet: read(DEPOSIT_KEY),
    apiKey: read(API_KEY),
    apiSecret: read(API_SECRET),
    apiPassphrase: read(API_PASS),
    tradeAmount: read(TRADE_AMOUNT_KEY) || "10",
  };
}

export function saveWalletFormPrefs(input: {
  depositWallet: string;
  apiKey: string;
  apiSecret: string;
  apiPassphrase: string;
  tradeAmount: string;
}) {
  write(DEPOSIT_KEY, input.depositWallet.trim());
  write(API_KEY, input.apiKey.trim());
  write(API_SECRET, input.apiSecret.trim());
  write(API_PASS, input.apiPassphrase.trim());
  write(TRADE_AMOUNT_KEY, input.tradeAmount.trim());
}
