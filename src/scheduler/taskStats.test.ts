import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Site, type Task, type TaskLog } from '../db/schema';
import { buildContext, type Snapshot } from './context';
import { durationStats, historyGrid, historyItem, taskRuns, weekdayWork, workTypeStats } from './taskStats';

const at = (date: string, hhmm: string) => {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(y, mo - 1, d, h, m).getTime();
};
const site = (id: string, name: string): Site => ({ id, name }) as Site;
const task = (id: string, siteId: string, name: string, extra: Partial<Task> = {}): Task => ({
  id,
  siteId,
  name,
  frequency: { type: 'weekly', times: 1 },
  preferredDays: [1],
  allowedDays: [1, 2, 3, 4, 5],
  holidayPolicy: 'skip',
  estimateMin: 30,
  active: true,
  order: 0,
  ...extra,
});
let n = 0;
const log = (date: string, taskId: string, siteId: string, from?: string, to?: string): TaskLog => ({
  id: `l${n++}`,
  date,
  taskId,
  siteId,
  segments: from && to ? [{ start: at(date, from), end: at(date, to) }] : [],
  done: true,
  doneAt: at(date, to ?? '12:00'),
});

describe('durationStats', () => {
  it('laskee mediaanin, keskiarvon ja hajonnan', () => {
    const s = durationStats([71, 48, 62, 54, 54, 54])!;
    expect(s).toMatchObject({ n: 6, min: 48, max: 71, median: 54 });
    expect(s.mean).toBeCloseTo(57.17, 1);
    expect(s.sd).toBeCloseTo(8.11, 1);
  });
  it('yksi kerta: hajonta 0, tyhjä: ei tilastoa', () => {
    expect(durationStats([20])!.sd).toBe(0);
    expect(durationStats([])).toBeUndefined();
  });
});

describe('työajat', () => {
  const sites = [site('a', 'Kaakelipolku 1'), site('b', 'Nuppikuja 1')];
  const tasks = [
    task('pa', 'a', 'Porrashuoneet ylhäältä alas'),
    task('pb', 'b', 'Porrashuoneet ylhäältä alas'),
    task('wa', 'a', 'Pesulan siivous'),
    task('wb', 'b', 'Pesula ja kuivaushuone'),
    task('plus', 'a', 'Porrasaskelmat (plus)', { frequency: { type: 'interval', days: 30 }, linkedTaskId: 'pa' }),
  ];
  const snap: Snapshot = {
    settings: DEFAULT_SETTINGS,
    sites,
    tasks,
    logs: [
      log('2026-11-30', 'pa', 'a', '8:00', '9:00'),
      log('2026-12-07', 'pa', 'a', '8:00', '8:50'),
      // Plus-kierros: pidempi, ei kuulu tavalliseen kestoon
      log('2026-12-14', 'pa', 'a', '8:00', '9:30'),
      log('2026-12-14', 'plus', 'a'),
      log('2026-12-07', 'pb', 'b', '10:00', '11:20'),
      log('2026-12-07', 'wa', 'a', '9:00', '9:15'),
      log('2026-12-08', 'wb', 'b', '9:00', '9:20'),
      // Kesken jäänyt tai liian lyhyt ei kelpaa
      { ...log('2026-12-09', 'wb', 'b', '9:00', '9:00') },
    ],
    visits: [],
    days: [],
    extras: [],
  };

  it('kerrat vanhimmasta uusimpaan ilman plus-kierrosta', () => {
    const runs = taskRuns(snap);
    expect(runs.get('pa')!.map((r) => r.min)).toEqual([60, 50]);
    expect(runs.get('wb')!.map((r) => r.min)).toEqual([20]);
    expect(runs.has('plus')).toBe(false);
  });

  it('ryhmittelee työtyypeittäin ja yhdistää pesulan nimet', () => {
    const types = workTypeStats(snap);
    expect(types.map((t) => t.label)).toEqual(['Porrashuoneet', 'Pesula']);
    const porras = types[0];
    expect(porras.all.n).toBe(3);
    // Pisin tyypillinen kesto ensin
    expect(porras.tasks.map((t) => t.site?.name)).toEqual(['Nuppikuja 1', 'Kaakelipolku 1']);
    expect(types[1].tasks).toHaveLength(2);
  });
});

describe('kellotettu työ viikonpäivittäin', () => {
  it('laskee työpäivien kellotetun ajan ennen annettua päivää', () => {
    const t = task('t', 'a', 'Aula');
    const snap: Snapshot = {
      settings: DEFAULT_SETTINGS,
      sites: [site('a', 'A')],
      tasks: [t],
      logs: [log('2026-12-07', 't', 'a', '8:00', '9:00'), log('2026-12-14', 't', 'a', '8:00', '8:30'), log('2026-12-15', 't', 'a', '8:00', '8:10')],
      visits: [],
      days: ['2026-12-07', '2026-12-14', '2026-12-15'].map((date) => ({ date, start: at(date, '7:00'), end: at(date, '15:00'), pauses: [] })),
      extras: [],
    };
    const wd = weekdayWork(snap, buildContext(snap), '2026-12-15', at('2026-12-15', '16:00'));
    expect(wd[0].days).toEqual([60, 30]);
    expect(wd[0].stats?.median).toBe(45);
    // Tiistai on vasta kesken, ei mukana
    expect(wd[1].days).toEqual([]);
  });
});

describe('historia', () => {
  const TODAY = '2026-12-17'; // torstai
  const weekly = task('w', 'a', 'Aula', { frequency: { type: 'weekly', times: 1 }, preferredDays: [1], allowedDays: [1, 2, 3, 4, 5] });
  const weeklyDone = task('wd', 'a', 'Sauna', { frequency: { type: 'weekly', times: 1 }, preferredDays: [4], allowedDays: [4] });
  const plus = task('p', 'a', 'Porrasaskelmat (plus)', { frequency: { type: 'interval', days: 30 } });
  const monthly = task('m', 'b', 'Kerhohuoneen siivous', { frequency: { type: 'monthly', everyMonths: 1 } });
  const snap: Snapshot = {
    settings: DEFAULT_SETTINGS,
    sites: [site('a', 'A'), site('b', 'B')],
    tasks: [weekly, weeklyDone, plus, monthly, task('m2', 'a', 'Kerhohuoneen siivous', { frequency: { type: 'monthly', everyMonths: 1 } })],
    logs: [log('2026-12-10', 'w', 'a'), log('2026-12-17', 'wd', 'a'), log('2026-11-12', 'p', 'a'), log('2026-12-02', 'm', 'b')],
    visits: [],
    days: [],
    extras: [],
  };
  const ctx = buildContext(snap);

  it('viikkotyö: tekemättä ja maanantai ohi = myöhässä', () => {
    const h = historyItem(weekly, TODAY, ctx);
    expect(h.state).toBe('late');
    expect(h.daysSince).toBe(7);
  });
  it('tänään tehty on ajallaan', () => {
    expect(historyItem(weeklyDone, TODAY, ctx)).toMatchObject({ state: 'ok', daysSince: 0 });
  });
  it('liukuva väli: 35 pv / 30 pv = 5 pv myöhässä', () => {
    expect(historyItem(plus, TODAY, ctx)).toMatchObject({ state: 'late', overDays: 5, daysSince: 35 });
  });
  it('viikkotyö, jonka voi tehdä vain to: torstaina tekemättä = pian', () => {
    const t = task('s2', 'a', 'Sauna', { preferredDays: [4], allowedDays: [4] });
    expect(historyItem(t, TODAY, ctx).state).toBe('soon');
    // Tiistaina joustoa vielä on
    expect(historyItem(task('s3', 'a', 'Sauna', { preferredDays: [4], allowedDays: [4, 5] }), '2026-12-15', ctx).state).toBe('ok');
  });
  it('kuukausityö tehty tässä kuussa = ajallaan', () => {
    expect(historyItem(monthly, TODAY, ctx).state).toBe('ok');
  });

  it('ruudukko: vain useammassa kohteessa toistuvat tyypit sarakkeiksi', () => {
    const g = historyGrid(snap, ctx, TODAY);
    expect(g.types).toEqual(['Kerhohuoneen siivous']);
    expect(g.rows.map((r) => r.site.id)).toEqual(['a', 'b']);
    expect(g.attention.map((i) => i.task.id).slice(0, 2)).toEqual(['p', 'w']);
    expect(g.counts.late).toBe(2);
  });
});
