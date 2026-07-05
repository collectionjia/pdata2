import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChainlinkPrediction } from "./chainlinkPredict";
import { fetchChainlinkPrediction } from "./chainlinkPredict";
import { CHAINLINK_METHODS, type ChainlinkMethod } from "./chainlinkModels";
import { buildHybridEntries } from "./hybridPredict";
import { fetchKronosPrediction } from "./kronosPredict";
import type { KronosPrediction } from "./kronosPredict";
import type { PredictEntry } from "./multiPredictConclusion";
import { buildMultiPredictConclusion } from "./multiPredictConclusion";
import {
  hybridToHistoryPayload,
  recordPredictHistory,
} from "./predictHistoryApi";

const CACHE_KEY = "pdata2_multi_predict_cache_v2";

type MultiPredictCache = {
  window_end_at: number;
  kronos: KronosPrediction | null;
  kronos_error: string | null;
  chainlink: Record<ChainlinkMethod, ChainlinkPrediction | null>;
  chainlink_errors: Partial<Record<ChainlinkMethod, string>>;
};

function readCache(): MultiPredictCache | null {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as MultiPredictCache;
  } catch {
    return null;
  }
}

function writeCache(cache: MultiPredictCache) {
  sessionStorage.setItem(CACHE_KEY, JSON.stringify(cache));
}

function clearCache() {
  sessionStorage.removeItem(CACHE_KEY);
}

function validOpenPrice(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return raw;
}

function emptyChainlink(): Record<ChainlinkMethod, ChainlinkPrediction | null> {
  return { linear: null, ewma: null, revert: null };
}

function toChainlinkEntries(
  results: Record<ChainlinkMethod, ChainlinkPrediction | null>,
  errors: Partial<Record<ChainlinkMethod, string>>,
): PredictEntry<ChainlinkPrediction>[] {
  return CHAINLINK_METHODS.map((m) => ({
    id: m.id,
    label: m.label,
    result: results[m.id],
    error: errors[m.id] ?? null,
  }));
}

async function runPredictBatch(input: {
  open: number;
  windowEnd: number;
  windowStart: number | null;
}) {
  const cResults = { ...emptyChainlink() };
  const cErrs: Partial<Record<ChainlinkMethod, string>> = {};
  let kronos: KronosPrediction | null = null;
  let kronosError: string | null = null;

  // Kronos 模型非线程安全：必须先单独完成，再并行 Chainlink。
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      kronos = await fetchKronosPrediction({
        open_price: input.open,
        window_end_at: input.windowEnd,
        window_start_at: input.windowStart,
        model_size: "base",
      });
      kronosError = null;
      break;
    } catch (err) {
      kronosError = err instanceof Error ? err.message : "Kronos 预测失败";
      if (attempt === 0 && /tensor|503|502|504/i.test(kronosError)) {
        await new Promise((r) => setTimeout(r, 800));
        continue;
      }
      break;
    }
  }

  await Promise.all(
    CHAINLINK_METHODS.map(async (m) => {
      try {
        cResults[m.id] = await fetchChainlinkPrediction({
          open_price: input.open,
          window_end_at: input.windowEnd,
          window_start_at: input.windowStart,
          method: m.id,
        });
      } catch (err) {
        cErrs[m.id] = err instanceof Error ? err.message : "预测失败";
      }
    }),
  );

  return { kronos, kronosError, cResults, cErrs };
}

async function saveSixPredictions(input: {
  cResults: Record<ChainlinkMethod, ChainlinkPrediction | null>;
  kronos: KronosPrediction | null;
  kronosError: string | null;
  chainlinkErrors: Partial<Record<ChainlinkMethod, string>>;
  open: number;
  windowEnd: number;
  windowStart: number | null;
}) {
  const hybrids = buildHybridEntries({
    kronos: input.kronos,
    kronosError: input.kronosError,
    chainlink: input.cResults,
    openPrice: input.open,
    windowEnd: input.windowEnd,
    windowStart: input.windowStart,
  });

  const saves: Promise<void>[] = [];
  for (const m of CHAINLINK_METHODS) {
    const result = input.cResults[m.id];
    if (result) saves.push(recordPredictHistory(result));
  }
  for (const entry of hybrids) {
    if (entry.result) {
      saves.push(recordPredictHistory(hybridToHistoryPayload(entry.result)));
    }
  }
  if (saves.length > 0) {
    await Promise.all(saves);
  }
}

export function useMultiPredict(input: {
  windowEnd: number | null;
  openPrice: string | null;
  windowStart: number | null;
}) {
  const [loading, setLoading] = useState(false);
  const [kronos, setKronos] = useState<KronosPrediction | null>(null);
  const [kronosError, setKronosError] = useState<string | null>(null);
  const [chainlink, setChainlink] = useState(emptyChainlink());
  const [chainlinkErrors, setChainlinkErrors] = useState<
    Partial<Record<ChainlinkMethod, string>>
  >({});
  const [refreshToken, setRefreshToken] = useState(0);
  const startedRef = useRef<number | null>(null);
  const savedHistoryRef = useRef<number | null>(null);
  const inflightRef = useRef(false);
  const forceRunRef = useRef(false);

  const rePredict = useCallback(() => {
    if (!input.windowEnd || !input.openPrice) return;
    clearCache();
    startedRef.current = null;
    savedHistoryRef.current = null;
    forceRunRef.current = true;
    setRefreshToken((t) => t + 1);
  }, [input.windowEnd, input.openPrice]);

  useEffect(() => {
    const { windowEnd, windowStart } = input;
    const openPrice = validOpenPrice(input.openPrice);
    if (!windowEnd || !openPrice) {
      if (windowEnd && startedRef.current !== windowEnd) {
        startedRef.current = null;
        savedHistoryRef.current = null;
        setKronos(null);
        setKronosError(null);
        setChainlink(emptyChainlink());
        setChainlinkErrors({});
        setLoading(false);
      }
      return;
    }

    const force = forceRunRef.current;
    forceRunRef.current = false;

    if (!force) {
      const cached = readCache();
      if (cached?.window_end_at === windowEnd) {
        if (cached.kronos || !cached.kronos_error) {
          setKronos(cached.kronos);
          setKronosError(cached.kronos_error);
          setChainlink(cached.chainlink);
          setChainlinkErrors(cached.chainlink_errors);
          startedRef.current = windowEnd;
          savedHistoryRef.current = windowEnd;
          setLoading(false);
          return;
        }
        clearCache();
      }

      if (startedRef.current === windowEnd || inflightRef.current) return;
    }

    const open = Number(openPrice);
    if (!Number.isFinite(open) || open <= 0) return;

    let cancelled = false;
    inflightRef.current = true;
    setLoading(true);
    setKronos(null);
    setKronosError(null);
    setChainlink(emptyChainlink());
    setChainlinkErrors({});

    void (async () => {
      const batch = await runPredictBatch({
        open,
        windowEnd,
        windowStart,
      });

      if (cancelled) return;

      setKronos(batch.kronos);
      setKronosError(batch.kronosError);
      setChainlink(batch.cResults);
      setChainlinkErrors(batch.cErrs);
      setLoading(false);
      startedRef.current = windowEnd;

      writeCache({
        window_end_at: windowEnd,
        kronos: batch.kronos,
        kronos_error: batch.kronosError,
        chainlink: batch.cResults,
        chainlink_errors: batch.cErrs,
      });

      if (savedHistoryRef.current !== windowEnd) {
        try {
          await saveSixPredictions({
            cResults: batch.cResults,
            kronos: batch.kronos,
            kronosError: batch.kronosError,
            chainlinkErrors: batch.cErrs,
            open,
            windowEnd,
            windowStart,
          });
          savedHistoryRef.current = windowEnd;
        } catch {
          // 预测结果仍展示；历史保存失败不阻断 UI
        }
      }
    })().finally(() => {
      inflightRef.current = false;
    });

    return () => {
      cancelled = true;
    };
  }, [input.windowEnd, input.openPrice, input.windowStart, refreshToken]);

  const chainlinkEntries = toChainlinkEntries(chainlink, chainlinkErrors);
  const chainlinkConclusion = buildMultiPredictConclusion(chainlinkEntries);

  const openNum = validOpenPrice(input.openPrice)
    ? Number(validOpenPrice(input.openPrice))
    : NaN;
  const hybridEntries = useMemo(
    () =>
      buildHybridEntries({
        kronos,
        kronosError,
        chainlink,
        openPrice: openNum,
        windowEnd: input.windowEnd ?? 0,
        windowStart: input.windowStart,
      }),
    [
      kronos,
      kronosError,
      chainlink,
      openNum,
      input.windowEnd,
      input.windowStart,
    ],
  );

  const hybridConclusion = buildMultiPredictConclusion(hybridEntries);

  const allEntries: PredictEntry<{ direction: string; predicted_close: number }>[] =
    [...chainlinkEntries, ...hybridEntries];
  const conclusion = buildMultiPredictConclusion(allEntries);

  return {
    loading,
    kronos,
    kronosError,
    chainlinkEntries,
    chainlinkConclusion,
    hybridEntries,
    hybridConclusion,
    conclusion,
    rePredict,
  };
}
