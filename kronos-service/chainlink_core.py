from __future__ import annotations

import asyncio
import json
import os
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterator

RTDS_URL = "wss://ws-live-data.polymarket.com"
CHAINLINK_STREAM = "https://data.chain.link/streams/btc-usd"
SYMBOL = "btc/usd"
FETCH_TIMEOUT_SEC = 8.0
FETCH_OPEN_TIMEOUT_SEC = 25.0
FETCH_RETRIES = 3
TICK_CACHE_TTL_SEC = 15.0

_tick_cache_lock = threading.Lock()
_tick_cache: tuple[float, list[tuple[int, float]]] | None = None

METHOD_CONFIGS: dict[str, dict[str, str]] = {
    "linear": {
        "label": "线性外推",
        "desc": "基于近期 Chainlink 价格斜率外推",
    },
    "ewma": {
        "label": "EWMA 趋势",
        "desc": "指数加权移动平均趋势延续",
    },
    "revert": {
        "label": "均值回归",
        "desc": "向本轮开始价回归",
    },
}


def list_methods() -> list[dict[str, str]]:
    return [
        {"id": key, "label": cfg["label"], "desc": cfg["desc"]}
        for key, cfg in METHOD_CONFIGS.items()
    ]


@contextmanager
def _no_proxy_env() -> Iterator[None]:
    keys = [
        "HTTP_PROXY",
        "HTTPS_PROXY",
        "ALL_PROXY",
        "http_proxy",
        "https_proxy",
        "all_proxy",
    ]
    saved = {k: os.environ.pop(k, None) for k in keys}
    try:
        yield
    finally:
        for k, v in saved.items():
            if v is not None:
                os.environ[k] = v


def _parse_tick(msg: dict[str, Any]) -> list[tuple[int, float]]:
    ticks: list[tuple[int, float]] = []
    payload = msg.get("payload") or {}
    if isinstance(payload.get("data"), list):
        for pt in payload["data"]:
            if "timestamp" in pt and "value" in pt:
                ticks.append((int(pt["timestamp"]), float(pt["value"])))
    elif "value" in payload and "timestamp" in payload:
        ticks.append((int(payload["timestamp"]), float(payload["value"])))
    return ticks


def _is_chainlink_msg(msg: dict[str, Any]) -> bool:
    topic = msg.get("topic")
    if topic and topic not in ("crypto_prices_chainlink", "crypto_prices"):
        return False
    payload = msg.get("payload") or {}
    symbol = str(payload.get("symbol", SYMBOL)).lower()
    if symbol and symbol not in ("", SYMBOL):
        return False
    return bool(_parse_tick(msg))


async def _fetch_ticks(timeout_sec: float = FETCH_TIMEOUT_SEC) -> list[tuple[int, float]]:
    import websockets

    ticks: list[tuple[int, float]] = []
    with _no_proxy_env():
        async with websockets.connect(
            RTDS_URL,
            ping_interval=10,
            open_timeout=FETCH_OPEN_TIMEOUT_SEC,
            close_timeout=5,
        ) as ws:
            sub = {
                "action": "subscribe",
                "subscriptions": [
                    {
                        "topic": "crypto_prices_chainlink",
                        "type": "*",
                        "filters": json.dumps({"symbol": SYMBOL}),
                    }
                ],
            }
            await ws.send(json.dumps(sub))
            loop = asyncio.get_event_loop()
            deadline = loop.time() + timeout_sec
            while loop.time() < deadline:
                remaining = deadline - loop.time()
                if remaining <= 0:
                    break
                try:
                    raw = await asyncio.wait_for(ws.recv(), timeout=min(remaining, 2.0))
                except asyncio.TimeoutError:
                    if len(ticks) >= 2:
                        break
                    continue
                try:
                    msg = json.loads(raw)
                except json.JSONDecodeError:
                    continue
                if not raw.strip() or not _is_chainlink_msg(msg):
                    continue
                ticks.extend(_parse_tick(msg))

    dedup: dict[int, float] = {}
    for ts, price in ticks:
        dedup[ts] = price
    return sorted(dedup.items(), key=lambda x: x[0])


def _format_fetch_error(exc: Exception) -> str:
    msg = str(exc).strip()
    lower = msg.lower()
    if "opening handshake" in lower or "timed out" in lower:
        return (
            "连接 Polymarket Chainlink 实时数据超时"
            f"（{RTDS_URL}）。请检查网络/代理是否可访问，或等待几秒后重试。"
        )
    if "connection refused" in lower or "connect" in lower:
        return f"无法连接 Chainlink 数据源（{RTDS_URL}）：{msg}"
    return msg


def _get_ticks_cached(timeout_sec: float = FETCH_TIMEOUT_SEC) -> list[tuple[int, float]]:
    global _tick_cache
    now = time.time()
    with _tick_cache_lock:
        if _tick_cache and now - _tick_cache[0] < TICK_CACHE_TTL_SEC:
            return list(_tick_cache[1])

    last_err: Exception | None = None
    for attempt in range(FETCH_RETRIES):
        try:
            ticks = asyncio.run(_fetch_ticks(timeout_sec))
            with _tick_cache_lock:
                _tick_cache = (time.time(), ticks)
            return ticks
        except Exception as exc:
            last_err = exc
            if attempt + 1 >= FETCH_RETRIES:
                break
            time.sleep(1.5 * (attempt + 1))

    assert last_err is not None
    raise RuntimeError(_format_fetch_error(last_err)) from last_err


def _normalize_method(method: str | None) -> str:
    key = (method or "linear").lower()
    if key not in METHOD_CONFIGS:
        raise ValueError(f"不支持的 Chainlink 预测方式: {method}，可选 linear / ewma / revert")
    return key


def _linear_predict(
    ticks: list[tuple[int, float]], target_ms: int
) -> tuple[float, float]:
    if len(ticks) < 2:
        price = ticks[-1][1] if ticks else 0.0
        return price, 0.0
    use = ticks[-min(120, len(ticks)) :]
    t0 = use[0][0] / 1000.0
    xs = [(t / 1000.0 - t0) for t, _ in use]
    ys = [p for _, p in use]
    n = len(xs)
    sx, sy = sum(xs), sum(ys)
    sxx = sum(x * x for x in xs)
    sxy = sum(x * y for x, y in zip(xs, ys))
    denom = n * sxx - sx * sx
    if abs(denom) < 1e-12:
        return ys[-1], 0.0
    slope = (n * sxy - sx * sy) / denom
    intercept = (sy - slope * sx) / n
    target_x = target_ms / 1000.0 - t0
    return intercept + slope * target_x, slope


def _ewma_predict(
    ticks: list[tuple[int, float]], target_ms: int, span: int = 30
) -> tuple[float, float]:
    if len(ticks) < 2:
        price = ticks[-1][1] if ticks else 0.0
        return price, 0.0
    alpha = 2.0 / (span + 1.0)
    ewma = ticks[0][1]
    last_ts = ticks[0][0]
    velocity = 0.0
    for ts, price in ticks[1:]:
        dt = max((ts - last_ts) / 1000.0, 0.001)
        inst_v = (price - ewma) / dt
        velocity = alpha * inst_v + (1 - alpha) * velocity
        ewma = alpha * price + (1 - alpha) * ewma
        last_ts = ts
    current = ticks[-1][1]
    dt_ahead = max((target_ms - ticks[-1][0]) / 1000.0, 0.0)
    return current + velocity * dt_ahead, velocity


def _revert_predict(
    ticks: list[tuple[int, float]],
    target_ms: int,
    open_price: float,
    window_start_ms: int,
    window_end_ms: int,
) -> tuple[float, float]:
    current = ticks[-1][1] if ticks else open_price
    total = max(window_end_ms - window_start_ms, 1)
    remaining = max(target_ms - ticks[-1][0] if ticks else 0, 0)
    frac = min(remaining / total, 1.0)
    # 越接近窗口结束，越靠近开始价（Polymarket 结算逻辑参考）
    strength = 0.35 + 0.45 * frac
    predicted = current + strength * (open_price - current)
    return predicted, strength


def run_chainlink_prediction(
    open_price: float,
    window_end_at: int,
    window_start_at: int | None = None,
    method: str = "linear",
) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    end = datetime.fromtimestamp(window_end_at, tz=timezone.utc)
    if end <= now:
        raise ValueError("当前窗口已结束，无法预测")

    m = _normalize_method(method)
    window_start = window_start_at or (window_end_at - 300)
    window_start_ms = window_start * 1000
    window_end_ms = window_end_at * 1000
    target_ms = window_end_ms

    ticks = _get_ticks_cached()
    if len(ticks) < 2:
        raise ValueError("Chainlink 价格数据不足，请稍后重试")

    current_price = ticks[-1][1]

    if m == "linear":
        predicted_close, meta = _linear_predict(ticks, target_ms)
        meta_label = f"斜率 ${meta:.4f}/s"
    elif m == "ewma":
        predicted_close, meta = _ewma_predict(ticks, target_ms)
        meta_label = f"EWMA 速度 ${meta:.4f}/s"
    else:
        predicted_close, meta = _revert_predict(
            ticks, target_ms, open_price, window_start_ms, window_end_ms
        )
        meta_label = f"回归强度 {meta:.2f}"

    diff = predicted_close - open_price
    direction = "Up" if predicted_close >= open_price else "Down"
    direction_cn = "上涨 (Up)" if direction == "Up" else "下跌 (Down)"
    seconds_left = (end - now).total_seconds()
    pred_len = max(1, min(120, int(seconds_left // 60) + 1))

    path = []
    step_ms = max((target_ms - ticks[-1][0]) // max(pred_len, 1), 1000)
    for i in range(1, pred_len + 1):
        pt_ms = ticks[-1][0] + step_ms * i
        if m == "linear":
            p, _ = _linear_predict(ticks, pt_ms)
        elif m == "ewma":
            p, _ = _ewma_predict(ticks, pt_ms)
        else:
            p, _ = _revert_predict(
                ticks, pt_ms, open_price, window_start_ms, window_end_ms
            )
        path.append(
            {
                "time": datetime.fromtimestamp(
                    pt_ms / 1000, tz=timezone.utc
                ).isoformat(),
                "close": round(p, 2),
            }
        )

    cfg = METHOD_CONFIGS[m]
    return {
        "predicted_close": round(predicted_close, 2),
        "open_price": round(open_price, 2),
        "diff": round(diff, 2),
        "direction": direction,
        "direction_cn": direction_cn,
        "pred_len": pred_len,
        "lookback": len(ticks),
        "model": "Chainlink BTC/USD Stream",
        "model_size": m,
        "model_label": cfg["label"],
        "method": m,
        "method_meta": meta_label,
        "source": "chainlink",
        "current_price": round(current_price, 2),
        "device": "polymarket-rtds",
        "window_end_at": window_end_at,
        "window_start_at": window_start,
        "window_end_price": round(predicted_close, 2),
        "window_start_price": round(open_price, 2),
        "generated_at": now.isoformat(),
        "repo": CHAINLINK_STREAM,
        "path": path,
    }
