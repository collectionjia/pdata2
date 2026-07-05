import { useCallback, useState } from "react";
import {
  fetchKronosPrediction,
  type KronosPrediction,
} from "./kronosPredict";
import { type KronosModelSize } from "./kronosModels";
import { loadKronosModel, saveKronosModel } from "./predictPrefsStore";

export function useKronosPredict() {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<KronosPrediction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modelSize, setModelSizeState] = useState<KronosModelSize>(loadKronosModel);

  const setModelSize = useCallback((size: KronosModelSize) => {
    saveKronosModel(size);
    setModelSizeState(size);
  }, []);

  const predict = useCallback(
    async (input: {
      open_price: string | null;
      window_end_at: number | null;
      window_start_at?: number | null;
      model_size?: KronosModelSize;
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

      const size = input.model_size ?? modelSize;

      setLoading(true);
      setError(null);
      try {
        const data = await fetchKronosPrediction({
          open_price: open,
          window_end_at: input.window_end_at,
          window_start_at: input.window_start_at,
          model_size: size,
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
    [modelSize],
  );

  const restore = useCallback((data: KronosPrediction) => {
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
    modelSize,
    setModelSize,
    predict,
    restore,
    clear,
  };
}
