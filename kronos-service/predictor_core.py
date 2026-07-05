from __future__ import annotations

import os
import sys
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
import pandas as pd

VENDOR = Path(__file__).parent / "vendor" / "Kronos"
if VENDOR.exists():
    sys.path.insert(0, str(VENDOR))

_predictors: dict[str, dict[str, Any]] = {}
_load_errors: dict[str, str] = {}
_lock = threading.Lock()
_predict_lock = threading.Lock()

BINANCE_KLINES = "https://api.binance.com/api/v3/klines"
DEFAULT_LOOKBACK = 400
MAX_PRED_LEN = 120

MODEL_CONFIGS: dict[str, dict[str, Any]] = {
    "mini": {
        "label": "Kronos-mini（快速）",
        "tokenizer": "NeoQuasar/Kronos-Tokenizer-2k",
        "model": "NeoQuasar/Kronos-mini",
        "max_context": 2048,
    },
    "small": {
        "label": "Kronos-small（平衡）",
        "tokenizer": "NeoQuasar/Kronos-Tokenizer-base",
        "model": "NeoQuasar/Kronos-small",
        "max_context": 512,
    },
    "base": {
        "label": "Kronos-base（精准）",
        "tokenizer": "NeoQuasar/Kronos-Tokenizer-base",
        "model": "NeoQuasar/Kronos-base",
        "max_context": 512,
    },
}


def _as_timestamp_series(ts) -> pd.Series:
    """Kronos calc_time_stamps 需要 Series（有 .dt），不能是 DatetimeIndex。"""
    if isinstance(ts, pd.DatetimeIndex):
        return pd.Series(ts, name="timestamps")
    if isinstance(ts, pd.Series):
        return ts
    return pd.Series(pd.to_datetime(ts), name="timestamps")


def _pick_device() -> str:
    explicit = os.environ.get("KRONOS_DEVICE", "").strip()
    if explicit:
        return explicit
    try:
        import torch

        if torch.cuda.is_available():
            return "cuda:0"
        if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
            return "mps"
    except Exception:
        pass
    return "cpu"


def _normalize_model_size(model_size: str | None) -> str:
    size = (model_size or os.environ.get("KRONOS_MODEL_SIZE", "mini")).lower()
    if size not in MODEL_CONFIGS:
        raise ValueError(f"不支持的模型: {model_size}，可选 mini / small / base")
    return size


def _ensure_predictor(model_size: str = "mini"):
    size = _normalize_model_size(model_size)
    if size in _predictors:
        return _predictors[size]
    with _lock:
        if size in _predictors:
            return _predictors[size]
        if not VENDOR.exists():
            msg = "Kronos 源码未安装。请运行: cd kronos-service && ./setup.sh"
            _load_errors[size] = msg
            raise RuntimeError(msg)
        try:
            from model import Kronos, KronosPredictor, KronosTokenizer

            cfg = MODEL_CONFIGS[size]
            device = _pick_device()
            tokenizer = KronosTokenizer.from_pretrained(cfg["tokenizer"])
            model = Kronos.from_pretrained(cfg["model"])
            bundle = {
                "predictor": KronosPredictor(
                    model,
                    tokenizer,
                    device=device,
                    max_context=cfg["max_context"],
                ),
                "model_id": cfg["model"],
                "model_size": size,
                "model_label": cfg["label"],
                "device": device,
            }
            _predictors[size] = bundle
            _load_errors.pop(size, None)
            return bundle
        except Exception as exc:
            _load_errors[size] = str(exc)
            raise RuntimeError(str(exc)) from exc


def fetch_btc_1m_klines(limit: int = 512) -> pd.DataFrame:
    params = {"symbol": "BTCUSDT", "interval": "1m", "limit": limit}
    # Binance API 直连即可，忽略终端 SOCKS 代理避免 socksio 依赖问题
    with httpx.Client(timeout=30.0, trust_env=False) as client:
        resp = client.get(BINANCE_KLINES, params=params)
        resp.raise_for_status()
        rows = resp.json()

    records = []
    for row in rows:
        records.append(
            {
                "timestamps": pd.to_datetime(int(row[0]), unit="ms", utc=True),
                "open": float(row[1]),
                "high": float(row[2]),
                "low": float(row[3]),
                "close": float(row[4]),
                "volume": float(row[5]),
            }
        )

    df = pd.DataFrame(records)
    df["amount"] = df["close"] * df["volume"]
    return df


def run_prediction(
    open_price: float,
    window_end_at: int,
    window_start_at: int | None = None,
    model_size: str = "mini",
) -> dict[str, Any]:
    with _predict_lock:
        return _run_prediction_inner(
            open_price,
            window_end_at,
            window_start_at,
            model_size,
        )


def _run_prediction_inner(
    open_price: float,
    window_end_at: int,
    window_start_at: int | None = None,
    model_size: str = "mini",
) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    end = datetime.fromtimestamp(window_end_at, tz=timezone.utc)
    if end <= now:
        raise ValueError("当前窗口已结束，无法预测")

    seconds_left = (end - now).total_seconds()
    pred_len = max(1, min(MAX_PRED_LEN, int(seconds_left // 60) + 1))

    df = fetch_btc_1m_klines(limit=512)
    if len(df) < pred_len + 32:
        raise ValueError("K 线数据不足，无法预测")

    lookback = min(DEFAULT_LOOKBACK, len(df) - pred_len)
    if lookback < 64:
        raise ValueError("历史 K 线过短，无法预测")

    hist = df.iloc[-(lookback + pred_len) : -pred_len].copy()
    if len(hist) != lookback:
        hist = hist.tail(lookback).copy()
    if len(hist) != lookback:
        raise ValueError(f"历史窗口长度异常: 期望 {lookback}，实际 {len(hist)}")

    x_df = hist[["open", "high", "low", "close", "volume", "amount"]]
    x_timestamp = _as_timestamp_series(hist["timestamps"])
    if len(x_timestamp) != len(x_df):
        x_timestamp = x_timestamp.iloc[: len(x_df)].reset_index(drop=True)

    start_pred = hist["timestamps"].iloc[-1] + pd.Timedelta(minutes=1)
    y_timestamp = _as_timestamp_series(
        pd.date_range(start=start_pred, periods=pred_len, freq="1min", tz=timezone.utc)
    )

    bundle = _ensure_predictor(model_size)
    predictor = bundle["predictor"]
    max_context = int(MODEL_CONFIGS[bundle["model_size"]]["max_context"])
    if lookback + pred_len > max_context:
        lookback = max(64, max_context - pred_len)
        hist = df.iloc[-(lookback + pred_len) : -pred_len].copy()
        x_df = hist[["open", "high", "low", "close", "volume", "amount"]]
        x_timestamp = _as_timestamp_series(hist["timestamps"])

    pred_df = predictor.predict(
        df=x_df,
        x_timestamp=x_timestamp,
        y_timestamp=y_timestamp,
        pred_len=pred_len,
        T=1.0,
        top_p=0.9,
        sample_count=1,
        verbose=False,
    )

    predicted_close = float(pred_df["close"].iloc[-1])
    diff = predicted_close - open_price
    direction = "Up" if predicted_close >= open_price else "Down"
    direction_cn = "上涨 (Up)" if direction == "Up" else "下跌 (Down)"

    path = []
    for ts, row in pred_df.iterrows():
        path.append(
            {
                "time": ts.isoformat(),
                "close": round(float(row["close"]), 2),
            }
        )

    return {
        "predicted_close": round(predicted_close, 2),
        "open_price": round(open_price, 2),
        "diff": round(diff, 2),
        "direction": direction,
        "direction_cn": direction_cn,
        "pred_len": pred_len,
        "lookback": lookback,
        "model": bundle["model_id"],
        "model_size": bundle["model_size"],
        "model_label": bundle["model_label"],
        "device": bundle["device"],
        "window_end_at": window_end_at,
        "window_start_at": window_start_at,
        "window_end_price": round(predicted_close, 2),
        "window_start_price": round(open_price, 2),
        "generated_at": now.isoformat(),
        "source": "kronos",
        "repo": "https://github.com/shiyu-coder/Kronos",
        "path": path,
    }


def warmup(model_size: str = "mini") -> None:
    """Load model weights (optional at startup)."""
    _ensure_predictor(model_size)


def list_models() -> list[dict[str, str]]:
    return [
        {"id": key, "label": cfg["label"], "model_id": cfg["model"]}
        for key, cfg in MODEL_CONFIGS.items()
    ]


def service_status() -> dict[str, Any]:
    return {
        "ready": len(_predictors) > 0,
        "loaded_models": list(_predictors.keys()),
        "vendor_installed": VENDOR.exists(),
        "load_errors": _load_errors,
        "models": list_models(),
    }
