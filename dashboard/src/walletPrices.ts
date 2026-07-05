export type MarketPrices = {
  up?: string | null;
  down?: string | null;
};

export type CurrentMarketTokens = {
  upTokenId?: string | null;
  downTokenId?: string | null;
};

export function isDownSide(side: string) {
  return side.toLowerCase().includes("down");
}

function isCurrentMarketToken(
  tokenId: string | null | undefined,
  current: CurrentMarketTokens | undefined,
) {
  if (!tokenId || !current) return false;
  return (
    tokenId === current.upTokenId || tokenId === current.downTokenId
  );
}

export function resolveMarketPrice(
  side: string,
  apiPrice: string | null | undefined,
  live: MarketPrices,
  options?: { tokenId?: string; current?: CurrentMarketTokens },
) {
  const onCurrent = isCurrentMarketToken(options?.tokenId, options?.current);
  if (onCurrent) {
    const fromHome = isDownSide(side) ? live.down : live.up;
    if (fromHome != null && fromHome !== "") return fromHome;
  }
  if (apiPrice != null && apiPrice !== "") return apiPrice;
  const fromHome = isDownSide(side) ? live.down : live.up;
  if (fromHome != null && fromHome !== "") return fromHome;
  return undefined;
}

export function fmtCents(v: string | null | undefined) {
  if (v == null || v === "") return "—";
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  return `${(n * 100).toFixed(1)}¢`;
}

export function pricePairLabel(
  buy: string | null | undefined,
  market: string | null | undefined,
) {
  const buyLabel = fmtCents(buy);
  const marketLabel = fmtCents(market);
  return { buyLabel, marketLabel };
}
