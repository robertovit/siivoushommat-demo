import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type TaskLog, type Visit, type WorkDay } from '../db/schema';
import type { Snapshot } from './context';
import { dayBreakdown, longestTravel } from './dayBreakdown';

const D = '2026-12-08';
const t = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(2026, 11, 8, h, m).getTime();
};
const visit = (id: string, siteId: string, a: string, b?: string): Visit => ({ id, date: D, siteId, start: t(a), end: b ? t(b) : undefined });
const log = (id: string, segs: [string, string][]): TaskLog => ({
  id,
  date: D,
  taskId: id,
  siteId: 's',
  segments: segs.map(([a, b]) => ({ start: t(a), end: t(b) })),
  done: true,
});
const snap = (p: Partial<Snapshot>): Snapshot => ({
  settings: DEFAULT_SETTINGS,
  sites: [],
  tasks: [],
  logs: [],
  visits: [],
  days: [],
  extras: [],
  ...p,
});

describe('dayBreakdown', () => {
  const day: WorkDay = { date: D, start: t('7:00'), end: t('10:00'), pauses: [{ type: 'lunch', start: t('8:20'), end: t('8:40') }] };
  const s = snap({
    days: [day],
    visits: [visit('v1', 'a', '7:10', '8:00'), visit('v2', 'b', '8:15', '9:50')],
    logs: [log('l1', [['7:15', '7:55']]), log('l2', [['8:15', '9:00']])],
  });
  const b = dayBreakdown(s, D, t('12:00'))!;

  it('jakaa päivän osioihin aikajärjestyksessä', () => {
    // tauko 8:20–8:40 osuu kellotuksen sisään ja katkaisee sen
    expect(b.slices.map((x) => x.part)).toEqual(['travel', 'visit', 'task', 'visit', 'travel', 'task', 'pause', 'task', 'visit', 'travel']);
  });

  it('laskee osioiden summat', () => {
    // tehtävät 40 + 5 + 20 = 65, tauko 20, käynnit 5 + 5 + 50 = 60, siirtymät 10 + 15 + 10 = 35
    expect(b.totals).toEqual({ task: 65, pause: 20, visit: 60, travel: 35 });
    expect(b.totals.task + b.totals.pause + b.totals.visit + b.totals.travel).toBe(180);
  });

  it('nimeää siirtymän käynnistä toiseen', () => {
    expect(longestTravel([b])).toMatchObject({ fromSiteId: 'a', toSiteId: 'b', start: t('8:00'), end: t('8:15') });
  });

  it('ilman päivän aloitusta rajat tulevat kirjauksista', () => {
    const x = dayBreakdown(snap({ visits: [visit('v', 'a', '7:30', '8:00')] }), D, t('12:00'))!;
    expect(x.start).toBe(t('7:30'));
    expect(x.totals.visit).toBe(30);
  });

  it('lopettamatta jäänyt aiempi päivä päättyy viimeiseen kirjaukseen', () => {
    const x = dayBreakdown(snap({ days: [{ date: D, start: t('7:00'), pauses: [] }], visits: [visit('v', 'a', '7:30', '8:00')] }), D, t('12:00') + 86_400_000)!;
    expect(x.end).toBe(t('8:00'));
  });

  it('palauttaa undefined tyhjälle päivälle', () => {
    expect(dayBreakdown(snap({}), D)).toBeUndefined();
  });
});
