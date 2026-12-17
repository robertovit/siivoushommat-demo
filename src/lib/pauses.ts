import type { Pause } from '../db/schema';

/** Aikavälin kesto (ms) ilman taukoja ja poissaoloja, jotka osuvat sen sisään. */
export function activeMs(start: number, end: number, pauses: Pause[], now = Date.now()): number {
  let paused = 0;
  for (const p of pauses) {
    const a = Math.max(start, p.start);
    const b = Math.min(end, p.end ?? now);
    if (b > a) paused += b - a;
  }
  return Math.max(0, end - start - paused);
}
