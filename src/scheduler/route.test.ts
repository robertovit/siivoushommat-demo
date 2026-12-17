import { describe, expect, it } from 'vitest';
import { SEED_SITES, SITE_COORDS } from '../data/seed';
import { WALK_PATHS } from '../data/paths';
import { DEFAULT_SETTINGS, type Task } from '../db/schema';
import { atTime } from '../lib/dates';
import { decodePolyline, fitProjection, spread, walkPath } from '../lib/geo';
import type { Snapshot } from './context';
import { planDay } from './planDay';
import { buildRoute } from './route';

const THU = '2026-12-10';

function task(id: string, siteId: string, p: Partial<Task> = {}): Task {
  return {
    id,
    siteId,
    name: id,
    frequency: { type: 'weekly', times: 1 },
    preferredDays: [4],
    allowedDays: [1, 2, 3, 4, 5],
    holidayPolicy: 'reschedule',
    estimateMin: 20,
    active: true,
    order: 0,
    ...p,
  };
}

function snap(): Snapshot {
  const start = atTime(THU, '07:05');
  return {
    settings: DEFAULT_SETTINGS,
    sites: [
      { id: 'A', name: 'Kohde A', order: 1 },
      { id: 'B', name: 'Kohde B', order: 2 },
      { id: 'C', name: 'Kohde C', order: 3 },
    ],
    tasks: [
      task('a1', 'A'),
      task('b1', 'B', { estimateMin: 30 }),
      task('b2', 'B', { estimateMin: 15 }),
      // C: ei tänään (pe), mutta viikolla jäljellä
      task('c1', 'C', { preferredDays: [5], allowedDays: [5], estimateMin: 40 }),
    ],
    logs: [{ id: 'l1', date: THU, taskId: 'a1', siteId: 'A', segments: [{ start, end: start + 25 * 60_000 }], done: true, doneAt: start + 25 * 60_000 }],
    visits: [{ id: 'v1', date: THU, siteId: 'A', start: atTime(THU, '07:00'), end: atTime(THU, '07:35') }],
    days: [{ date: THU, start: atTime(THU, '07:00'), pauses: [] }],
    extras: [],
  };
}

describe('päivän reitti', () => {
  it('tehty käynti ensin, sitten suunnitelman kohteet ja viikon muut kohteet erikseen', () => {
    const s = snap();
    const now = atTime(THU, '07:40');
    const route = buildRoute(s, planDay(s, THU, now));
    expect(route.stops.map((x) => [x.name, x.state])).toEqual([
      ['Kohde A', 'done'],
      ['Kohde B', 'next'],
    ]);
    expect(route.stops[0]).toMatchObject({ doneMin: 25, doneNames: ['a1'], remainingMin: 0 });
    expect(route.stops[1].items.map((i) => i.name).sort()).toEqual(['b1', 'b2']);
    expect(route.stops[1].remainingMin).toBe(route.stops[1].items.reduce((a, i) => a + i.min, 0));
    expect(route.remainingMin).toBe(route.stops[1].remainingMin);
    expect(route.elsewhere).toEqual([{ siteId: 'C', name: 'Kohde C', min: 40 }]);
  });

  it('viikonloppuna ei reittiä, mutta viikon jäljellä olevat näkyvät', () => {
    const s = snap();
    const sat = '2026-12-12';
    const route = buildRoute(s, planDay(s, sat, atTime(sat, '10:00')));
    expect(route.stops).toHaveLength(0);
  });
});

describe('kartta', () => {
  it('kaikilla kohdelistan kohteilla on sijainti ja reitit toisiinsa', () => {
    const names = SEED_SITES.map((s) => s.name);
    for (const n of names) expect(SITE_COORDS[n], n).toBeDefined();
    for (const a of names) for (const b of names) if (a !== b) expect(walkPath(a, b), `${a} → ${b}`).not.toBeNull();
    expect(Object.keys(WALK_PATHS)).toHaveLength((names.length * (names.length - 1)) / 2);
  });

  it('reitti alkaa lähtökohteen ja päättyy määränpään lähelle, myös toiseen suuntaan', () => {
    const [a, b] = ['Kisällinkatu 9', 'Sorvarinkatu 66'];
    const near = (p: [number, number], q: [number, number]) => Math.abs(p[0] - q[0]) < 0.001 && Math.abs(p[1] - q[1]) < 0.002;
    for (const [from, to] of [[a, b], [b, a]]) {
      const path = walkPath(from, to)!;
      expect(near(path[0], SITE_COORDS[from])).toBe(true);
      expect(near(path.at(-1)!, SITE_COORDS[to])).toBe(true);
    }
  });

  it('polylinen purku ja projektio', () => {
    // Googlen dokumentaation esimerkki
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([
      [38.5, -120.2],
      [40.7, -120.95],
      [43.252, -126.453],
    ]);
    const proj = fitProjection([[61.49, 23.79], [61.50, 23.81]], 300, 200, 10);
    const [x1, y1] = proj([61.49, 23.79]);
    const [x2, y2] = proj([61.50, 23.81]);
    expect(x2).toBeGreaterThan(x1);
    expect(y2).toBeLessThan(y1); // pohjoinen ylös
    for (const v of [x1, x2]) expect(v).toBeGreaterThanOrEqual(9.99);
    for (const v of [y1, y2]) expect(v).toBeLessThanOrEqual(190.01);
  });

  it('päällekkäiset pisteet levitetään erilleen', () => {
    const out = spread([[100, 100], [100, 100], [105, 102], [200, 50]], 20);
    for (let i = 0; i < out.length; i++)
      for (let j = i + 1; j < out.length; j++) expect(Math.hypot(out[i][0] - out[j][0], out[i][1] - out[j][1])).toBeGreaterThan(19.5);
    expect(out[3]).toEqual([200, 50]);
  });
});
