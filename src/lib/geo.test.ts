import { describe, expect, it } from 'vitest';
import { MAP_MAX_K, MAP_VIEW_HOME, applyView, zoomAt } from './geo';

describe('kartan zoomaus', () => {
  it('pitää zoomauspisteen paikallaan', () => {
    const v = zoomAt(MAP_VIEW_HOME, 2, 100, 50);
    expect(v.k).toBe(2);
    expect(applyView(v, [100, 50])).toEqual([100, 50]);
    const back = zoomAt(v, 0.5, 100, 50);
    expect(back.k).toBe(1);
    expect(back.tx).toBeCloseTo(0);
    expect(back.ty).toBeCloseTo(0);
  });

  it('rajaa skaalan', () => {
    let v = MAP_VIEW_HOME;
    for (let i = 0; i < 20; i++) v = zoomAt(v, 2, 0, 0);
    expect(v.k).toBe(MAP_MAX_K);
  });
});
