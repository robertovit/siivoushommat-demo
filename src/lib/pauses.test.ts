import { describe, expect, it } from 'vitest';
import { MIN } from './dates';
import { activeMs } from './pauses';

describe('käynnin kesto tauon kanssa', () => {
  const t0 = 1_000_000_000_000;
  it('käynnin aikainen tauko ei kasvata kestoa', () => {
    const pauses = [{ type: 'break' as const, start: t0 + 20 * MIN, end: t0 + 50 * MIN }];
    expect(activeMs(t0, t0 + 60 * MIN, pauses) / MIN).toBe(30);
  });
  it('käynnissä oleva tauko pysäyttää kellon', () => {
    const pauses = [{ type: 'break' as const, start: t0 + 10 * MIN }];
    expect(activeMs(t0, t0 + 25 * MIN, pauses, t0 + 25 * MIN) / MIN).toBe(10);
  });
  it('käynnin ulkopuoliset tauot eivät vaikuta', () => {
    const pauses = [{ type: 'away' as const, start: t0 - 30 * MIN, end: t0 - 5 * MIN }];
    expect(activeMs(t0, t0 + 15 * MIN, pauses) / MIN).toBe(15);
  });
});
