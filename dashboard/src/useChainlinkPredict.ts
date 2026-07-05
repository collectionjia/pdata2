import { useCallback, useState } from "react";
import { fetchChainlinkPrediction, type ChainlinkPrediction } from "./chainlinkPredict";
import { type ChainlinkMethod } from "./chainlinkModels";
import { loadChainlinkMethod, saveChainlinkMethod } from "./predictPrefsStore";

export function useChainlinkPredict() {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ChainlinkPrediction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [method, setMethodState] = useState<ChainlinkMethod>(loadChainlinkMethod);

  const setMethod = useCallback((m: ChainlinkMethod) => {
    saveChainlinkMethod(m);
    setMethodState(m);
  }, []);

  const predict = useCallback(
    async (input: {
      open_price: string | null;
      window_end_at: number | null;
      window_start_at?: number | null;
      method?: ChainlinkMethod;
    }) => {
      if (!input.open_price || !input.window_end_at) {
        setError("缺少本轮开始价或窗口结束时间");
        return false;
      }
      const open = Number(input.open_price);
      if (!Number.isFinite(open) || open <= 0) {
        setError("本轮开始价无效");
        return false;
      }

      const m = input.method ?? method;
      setLoading(true);
      setError(null);
      try {
        const data = await fetchChainlinkPrediction({
          open_price: open,
          window_end_at: input.window_end_at,
          window_start_at: input.window_start_at,
          method: m,
        });
        setResult(data);
        return true;
      } catch (err) {
        setResult(null);
        setError(err instanceof Error ? err.message : "预测失败");
        return false;
      } finally {
        setLoading(false);
      }
    },
    [method],
  );

  const restore = useCallback((data: ChainlinkPrediction) => {
    setResult(data);
    setError(null);
  }, []);

  const clear = useCallback(() => {
    setResult(null);
    setError(null);
  }, []);

  return {
    loading,
    result,
    error,
    method,
    setMethod,
    predict,
    restore,
    clear,
  };
}
