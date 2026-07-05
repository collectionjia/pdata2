from __future__ import annotations

import asyncio
import os
from contextlib import asynccontextmanager
from typing import Optional

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from chainlink_core import list_methods as list_chainlink_methods
from chainlink_core import run_chainlink_prediction
from predictor_core import list_models, run_prediction, service_status, warmup


class PredictRequest(BaseModel):
    open_price: float = Field(..., gt=0, description="窗口开盘价 / 目标价")
    window_end_at: int = Field(..., gt=0, description="窗口结束 Unix 秒")
    window_start_at: Optional[int] = Field(default=None, description="窗口开始 Unix 秒")
    model_size: Optional[str] = Field(default="mini", description="mini | small | base")


class ChainlinkPredictRequest(BaseModel):
    open_price: float = Field(..., gt=0)
    window_end_at: int = Field(..., gt=0)
    window_start_at: Optional[int] = Field(default=None)
    method: Optional[str] = Field(default="linear", description="linear | ewma | revert")


@asynccontextmanager
async def lifespan(_: FastAPI):
    preload = os.environ.get("KRONOS_PRELOAD", "0") == "1"
    if preload:
        loop = asyncio.get_event_loop()
        try:
            await loop.run_in_executor(None, warmup)
        except Exception:
            pass
    yield


app = FastAPI(
    title="Kronos BTC Predictor",
    description="基于 shiyu-coder/Kronos 的 BTC 窗口结束价预测",
    lifespan=lifespan,
)


@app.get("/health")
async def health():
    return service_status()


@app.get("/models")
async def models():
    return {"models": list_models()}


@app.get("/chainlink/methods")
async def chainlink_methods():
    return {"methods": list_chainlink_methods()}


@app.post("/predict/chainlink")
async def predict_chainlink(req: ChainlinkPredictRequest):
    loop = asyncio.get_event_loop()
    try:
        result = await loop.run_in_executor(
            None,
            run_chainlink_prediction,
            req.open_price,
            req.window_end_at,
            req.window_start_at,
            req.method or "linear",
        )
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"预测失败: {exc}") from exc


@app.post("/predict")
async def predict(req: PredictRequest):
    loop = asyncio.get_event_loop()
    try:
        result = await loop.run_in_executor(
            None,
            run_prediction,
            req.open_price,
            req.window_end_at,
            req.window_start_at,
            req.model_size or "mini",
        )
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"预测失败: {exc}") from exc
