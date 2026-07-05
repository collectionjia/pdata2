const STORAGE_KEY = "pdata2_predicted_windows";

export type PredictEngine = "kronos" | "chainlink";

function predictKey(windowEnd: number, engine: PredictEngine) {
  return `${windowEnd}:${engine}`;
}

function readSet(): Set<string> {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    return new Set(JSON.parse(raw) as string[]);
  } catch {
    return new Set();
  }
}

function writeSet(set: Set<string>) {
  const arr = [...set].slice(-100);
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(arr));
}

export function hasPredicted(windowEnd: number, engine: PredictEngine) {
  return readSet().has(predictKey(windowEnd, engine));
}

export function markPredicted(windowEnd: number, engine: PredictEngine) {
  const set = readSet();
  set.add(predictKey(windowEnd, engine));
  writeSet(set);
}

export function clearPredicted(windowEnd: number, engine: PredictEngine) {
  const set = readSet();
  set.delete(predictKey(windowEnd, engine));
  writeSet(set);
}

export function isRoundPredicted(windowEnd: number) {
  return (
    hasPredicted(windowEnd, "kronos") && hasPredicted(windowEnd, "chainlink")
  );
}
