import { CHAINLINK_METHODS, type ChainlinkMethod } from "./chainlinkModels";
import { KRONOS_MODELS, type KronosModelSize } from "./kronosModels";

const KRONOS_KEY = "pdata2_kronos_model";
const CHAINLINK_KEY = "pdata2_chainlink_method";

function readChoice<T extends string>(
  key: string,
  allowed: readonly T[],
  fallback: T,
): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw && (allowed as readonly string[]).includes(raw)) {
      return raw as T;
    }
  } catch {
    /* ignore */
  }
  return fallback;
}

function writeChoice(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

export function loadKronosModel(): KronosModelSize {
  return readChoice(
    KRONOS_KEY,
    KRONOS_MODELS.map((m) => m.id),
    "mini",
  );
}

export function saveKronosModel(size: KronosModelSize) {
  writeChoice(KRONOS_KEY, size);
}

export function loadChainlinkMethod(): ChainlinkMethod {
  return readChoice(
    CHAINLINK_KEY,
    CHAINLINK_METHODS.map((m) => m.id),
    "linear",
  );
}

export function saveChainlinkMethod(method: ChainlinkMethod) {
  writeChoice(CHAINLINK_KEY, method);
}
