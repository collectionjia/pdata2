import type { ScanOpportunity } from "./useNegRiskScan";

export type StrategyFilter = "all" | "sum_arb" | "high_conviction";

export type EndTimeFilter =
  | "all"
  | "7d"
  | "30d"
  | "90d"
  | "180d"
  | "365d";

const END_FILTER_DAYS: Record<Exclude<EndTimeFilter, "all">, number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
  "180d": 180,
  "365d": 365,
};

export function resolveEndAt(opp: ScanOpportunity): number | null {
  if (opp.end_at != null && Number.isFinite(opp.end_at)) {
    return opp.end_at;
  }
  if (!opp.end_date) return null;
  const ms = Date.parse(opp.end_date);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

export function matchesEndTimeFilter(
  opp: ScanOpportunity,
  filter: EndTimeFilter,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  if (filter === "all") return true;

  const endAt = resolveEndAt(opp);
  if (endAt == null) return false;

  const maxSec = nowSec + END_FILTER_DAYS[filter] * 86400;
  return endAt >= nowSec && endAt <= maxSec;
}

export function sortByEndAtAsc(opportunities: ScanOpportunity[]): ScanOpportunity[] {
  return [...opportunities].sort((a, b) => {
    const ea = resolveEndAt(a);
    const eb = resolveEndAt(b);
    if (ea == null && eb == null) return b.edge_pct - a.edge_pct;
    if (ea == null) return 1;
    if (eb == null) return -1;
    if (ea !== eb) return ea - eb;
    return b.edge_pct - a.edge_pct;
  });
}

export function filterOpportunities(
  opportunities: ScanOpportunity[],
  strategy: StrategyFilter,
  endTime: EndTimeFilter,
): ScanOpportunity[] {
  const filtered = opportunities.filter((opp) => {
    if (strategy !== "all" && opp.strategy !== strategy) return false;
    return matchesEndTimeFilter(opp, endTime);
  });
  return sortByEndAtAsc(filtered);
}
