import { useCallback, useEffect, useState } from "react";
import {
  fetchTpSl,
  saveTpSl,
  type OpenPosition,
  type TpSlSettings,
} from "./tpSlApi";

const DEFAULT: TpSlSettings = {
  enabled: false,
  take_profit_cents: 10,
  stop_loss_cents: 5,
  auto_order_enabled: false,
  auto_order_min_cents: 10,
  auto_order_max_cents: 95,
};

export function useTpSl(walletConnected: boolean) {
  const [tpsl, setTpsl] = useState<TpSlSettings>(DEFAULT);
  const [positions, setPositions] = useState<OpenPosition[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchTpSl();
      setTpsl({ ...DEFAULT, ...data.tpsl });
      setPositions(data.positions ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = setInterval(() => void refresh(), 5000);
    return () => clearInterval(id);
  }, [refresh, walletConnected]);

  const save = useCallback(async (next: TpSlSettings) => {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const saved = await saveTpSl(next);
      setTpsl(saved);
      setMessage("止盈止损策略已保存");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }, []);

  return {
    tpsl,
    setTpsl,
    positions,
    loading,
    saving,
    error,
    message,
    refresh,
    save,
  };
}
