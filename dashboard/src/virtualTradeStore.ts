export type VirtualCondition = "revert" | "both" | "kronos" | "chainlink";

export type VirtualOrder = {
  id: string;
  window_end_at: number;
  window_start_at: number;
  side: "up" | "down";
  direction_cn: string;
  entry_price: number;
  bet_amount: number;
  tokens: number;
  kronos_direction: string | null;
  chainlink_direction: string | null;
  revert_direction: string | null;
  created_at: string;
  settled: boolean;
};

export type VirtualSettlement = {
  id: string;
  order_id: string;
  window_end_at: number;
  side: "up" | "down";
  entry_price: number;
  bet_amount: number;
  tokens: number;
  open_price: number;
  actual_close: number;
  actual_direction: "up" | "down";
  hit: boolean;
  payout: number;
  pnl: number;
  balance_after: number;
  settled_at: string;
};

export type VirtualState = {
  enabled: boolean;
  initial_balance: number;
  balance: number;
  bet_amount: number;
  condition: VirtualCondition;
  orders: VirtualOrder[];
  settlements: VirtualSettlement[];
};

const STORAGE_KEY = "pdata2_virtual_trade";
const TRADED_KEY = "pdata2_virtual_traded_windows";

const DEFAULT: VirtualState = {
  enabled: false,
  initial_balance: 1000,
  balance: 1000,
  bet_amount: 10,
  condition: "revert",
  orders: [],
  settlements: [],
};

function readState(): VirtualState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT };
    const parsed = JSON.parse(raw) as Partial<VirtualState>;
    return {
      ...DEFAULT,
      ...parsed,
      orders: parsed.orders ?? [],
      settlements: parsed.settlements ?? [],
    };
  } catch {
    return { ...DEFAULT };
  }
}

function writeState(state: VirtualState) {
  const trimmed: VirtualState = {
    ...state,
    orders: state.orders.slice(0, 200),
    settlements: state.settlements.slice(0, 200),
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
}

export function loadVirtualState() {
  return readState();
}

export function saveVirtualState(state: VirtualState) {
  writeState(state);
}

function tradedWindows(): Set<number> {
  try {
    const raw = sessionStorage.getItem(TRADED_KEY);
    if (!raw) return new Set();
    return new Set(JSON.parse(raw) as number[]);
  } catch {
    return new Set();
  }
}

function markTradedWindow(windowEnd: number) {
  const set = tradedWindows();
  set.add(windowEnd);
  sessionStorage.setItem(
    TRADED_KEY,
    JSON.stringify([...set].slice(-100)),
  );
}

export function hasVirtualTraded(windowEnd: number) {
  return tradedWindows().has(windowEnd);
}

export function clearVirtualTradedMark(windowEnd: number) {
  const set = tradedWindows();
  set.delete(windowEnd);
  sessionStorage.setItem(TRADED_KEY, JSON.stringify([...set]));
}

export function resolveVirtualSide(
  condition: VirtualCondition,
  kronosDir: string | null | undefined,
  chainlinkDir: string | null | undefined,
  revertDir?: string | null | undefined,
): "up" | "down" | null {
  const k = normalizeDir(kronosDir);
  const c = normalizeDir(chainlinkDir);
  const r = normalizeDir(revertDir);

  if (condition === "revert") return r;
  if (condition === "kronos") return k;
  if (condition === "chainlink") return c;
  if (condition === "both") {
    if (k && c && k === c) return k;
    return null;
  }
  return null;
}

function normalizeDir(v: string | null | undefined): "up" | "down" | null {
  if (!v) return null;
  if (v.toLowerCase() === "up") return "up";
  if (v.toLowerCase() === "down") return "down";
  return null;
}

export function tryPlaceVirtualOrder(input: {
  windowEnd: number;
  windowStart: number;
  side: "up" | "down";
  entryPrice: number;
  betAmount: number;
  kronosDirection: string | null;
  chainlinkDirection: string | null;
  revertDirection: string | null;
}): { ok: true; state: VirtualState } | { ok: false; error: string; state: VirtualState } {
  const state = readState();
  if (hasVirtualTraded(input.windowEnd)) {
    return { ok: false, error: "本局已下单", state };
  }
  if (input.entryPrice <= 0 || input.entryPrice >= 1) {
    return { ok: false, error: "入场价格无效", state };
  }
  if (input.betAmount <= 0) {
    return { ok: false, error: "下单金额无效", state };
  }
  if (state.balance < input.betAmount) {
    return { ok: false, error: "余额不足", state };
  }

  const tokens = input.betAmount / input.entryPrice;
  const order: VirtualOrder = {
    id: crypto.randomUUID(),
    window_end_at: input.windowEnd,
    window_start_at: input.windowStart,
    side: input.side,
    direction_cn: input.side === "up" ? "上涨 (Up)" : "下跌 (Down)",
    entry_price: input.entryPrice,
    bet_amount: input.betAmount,
    tokens,
    kronos_direction: input.kronosDirection,
    chainlink_direction: input.chainlinkDirection,
    revert_direction: input.revertDirection,
    created_at: new Date().toISOString(),
    settled: false,
  };

  const next: VirtualState = {
    ...state,
    balance: state.balance - input.betAmount,
    orders: [order, ...state.orders],
  };
  writeState(next);
  markTradedWindow(input.windowEnd);
  return { ok: true, state: next };
}

export function trySettleVirtualOrders(input: {
  windowEnd: number;
  openPrice: number;
  actualClose: number;
}): VirtualState {
  const state = readState();
  const actualUp = input.actualClose >= input.openPrice;
  const actualDirection: "up" | "down" = actualUp ? "up" : "down";

  let balance = state.balance;
  const settlements: VirtualSettlement[] = [...state.settlements];
  const orders = state.orders.map((order) => {
    if (order.window_end_at !== input.windowEnd || order.settled) {
      return order;
    }

    const hit = order.side === actualDirection;
    const payout = hit ? order.tokens : 0;
    const pnl = payout - order.bet_amount;
    balance += payout;

    settlements.unshift({
      id: crypto.randomUUID(),
      order_id: order.id,
      window_end_at: order.window_end_at,
      side: order.side,
      entry_price: order.entry_price,
      bet_amount: order.bet_amount,
      tokens: order.tokens,
      open_price: input.openPrice,
      actual_close: input.actualClose,
      actual_direction: actualDirection,
      hit,
      payout,
      pnl,
      balance_after: balance,
      settled_at: new Date().toISOString(),
    });

    return { ...order, settled: true };
  });

  const next: VirtualState = { ...state, balance, orders, settlements };
  writeState(next);
  return next;
}

export function updateVirtualConfig(
  patch: Partial<
    Pick<
      VirtualState,
      "enabled" | "initial_balance" | "bet_amount" | "condition"
    >
  >,
): VirtualState {
  const state = readState();
  const next = { ...state, ...patch };
  writeState(next);
  return next;
}

export function resetVirtualAccount(initialBalance?: number): VirtualState {
  const state = readState();
  const initial = initialBalance ?? state.initial_balance;
  const next: VirtualState = {
    ...state,
    initial_balance: initial,
    balance: initial,
    orders: [],
    settlements: [],
  };
  writeState(next);
  sessionStorage.removeItem(TRADED_KEY);
  return next;
}
