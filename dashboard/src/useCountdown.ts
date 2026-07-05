import { useEffect, useState } from "react";

function fallbackWindowEnd(): number {
  const now = Math.floor(Date.now() / 1000);
  const start = Math.floor(now / 300) * 300;
  return start + 300;
}

function formatCountdown(secs: number): string {
  const s = Math.max(0, secs);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

export function useCountdown(windowEndAt: number | null | undefined) {
  const [remaining, setRemaining] = useState<number | null>(null);

  useEffect(() => {
    const end = windowEndAt ?? fallbackWindowEnd();

    const tick = () => {
      const now = Math.floor(Date.now() / 1000);
      setRemaining(Math.max(0, end - now));
    };

    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [windowEndAt]);

  return {
    remaining,
    label: remaining === null ? "—" : formatCountdown(remaining),
    urgent: remaining !== null && remaining <= 30,
  };
}
