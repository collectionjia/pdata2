import { useEffect, useRef } from "react";
import {
  hasPredicted,
  markPredicted,
  type PredictEngine,
} from "./autoPredictStore";
import {
  latestHistoryFor,
  recordToChainlink,
  recordToKronos,
} from "./predictionFromHistory";
import type { PredictionRecord } from "./types";
import type { ChainlinkMethod } from "./chainlinkModels";
import type { ChainlinkPrediction } from "./chainlinkPredict";
import type { KronosPrediction } from "./kronosPredict";
import type { KronosModelSize } from "./kronosModels";

type PredictFn = (input: {
  open_price: string | null;
  window_end_at: number | null;
  window_start_at?: number | null;
  model_size?: KronosModelSize;
  method?: ChainlinkMethod;
}) => Promise<boolean>;

export function useAutoPredict(input: {
  windowEnd: number | null;
  openPrice: string | null;
  windowStart: number | null;
  history: PredictionRecord[];
  kronosPredict: PredictFn;
  kronosRestore: (data: KronosPrediction) => void;
  kronosClear: () => void;
  kronosModelSize: KronosModelSize;
  chainlinkPredict: PredictFn;
  chainlinkRestore: (data: ChainlinkPrediction) => void;
  chainlinkClear: () => void;
  chainlinkMethod: ChainlinkMethod;
}) {
  const startedRef = useRef<number | null>(null);

  useEffect(() => {
    const windowEnd = input.windowEnd;
    if (!windowEnd) return;

    for (const engine of ["kronos", "chainlink"] as PredictEngine[]) {
      const rec = latestHistoryFor(
        input.history,
        windowEnd,
        engine,
      );
      if (rec) markPredicted(windowEnd, engine);
    }
  }, [input.windowEnd, input.history]);

  useEffect(() => {
    const {
      windowEnd,
      openPrice,
      windowStart,
      history,
      kronosPredict,
      kronosRestore,
      kronosClear,
      kronosModelSize,
      chainlinkPredict,
      chainlinkRestore,
      chainlinkClear,
      chainlinkMethod,
    } = input;

    if (!windowEnd) return;

    if (!openPrice) {
      if (startedRef.current !== windowEnd) {
        kronosClear();
        chainlinkClear();
      }
      return;
    }

    if (startedRef.current === windowEnd) return;
    startedRef.current = windowEnd;

    let cancelled = false;

    async function runEngine(
      engine: PredictEngine,
      source: string,
      predict: PredictFn,
      extra?: { model_size?: KronosModelSize; method?: ChainlinkMethod },
    ) {
      const rec = latestHistoryFor(history, windowEnd!, source);
      if (rec) {
        if (engine === "kronos") {
          kronosRestore(recordToKronos(rec));
        } else {
          chainlinkRestore(recordToChainlink(rec));
        }
        markPredicted(windowEnd!, engine);
        return;
      }

      if (hasPredicted(windowEnd!, engine)) return;

      const ok = await predict({
        open_price: openPrice,
        window_end_at: windowEnd,
        window_start_at: windowStart,
        ...extra,
      });
      if (!cancelled && ok) {
        markPredicted(windowEnd!, engine);
      }
    }

    kronosClear();
    chainlinkClear();

    void (async () => {
      await Promise.all([
        runEngine("kronos", "kronos", kronosPredict, {
          model_size: kronosModelSize,
        }),
        runEngine("chainlink", "chainlink", chainlinkPredict, {
          method: chainlinkMethod,
        }),
      ]);
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 每局 windowEnd + openPrice 就绪时自动预测一次
  }, [input.windowEnd, input.openPrice]);
}
