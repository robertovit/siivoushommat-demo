import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Task, type TaskLog, type Visit } from '../db/schema';
import { atTime } from '../lib/dates';
import type { Snapshot } from './context';
import { buildEstimator } from './estimates';

const D = '2026-12-07';
const task = (id: string): Task => ({
  id,
  siteId: 'A',
  name: id,
  frequency: { type: 'weekly', times: 1 },
  preferredDays: [],
  allowedDays: [1, 2, 3, 4, 5],
  holidayPolicy: 'reschedule',
  estimateMin: 20,
  active: true,
  order: 0,
});
const visit = (id: string, from: string, to: string): Visit => ({ id, date: D, siteId: 'A', start: atTime(D, from), end: atTime(D, to) });
const timed = (taskId: string, visitId: string, from: string, min: number): TaskLog => ({
  id: `${taskId}-${visitId}`,
  date: D,
  taskId,
  siteId: 'A',
  visitId,
  segments: [{ start: atTime(D, from), end: atTime(D, from) + min * 60_000 }],
  done: true,
});
const snap = (visits: Visit[], logs: TaskLog[]): Snapshot => ({
  settings: DEFAULT_SETTINGS,
  sites: [{ id: 'A', name: 'A', order: 1 }],
  tasks: [task('aula'), task('pesula')],
  logs,
  visits,
  days: [],
  extras: [],
});

describe('käynnin muu aika', () => {
  it('kellotetuista käynneistä: käynti miinus työt', () => {
    const est = buildEstimator(snap([visit('v', '08:00', '08:30')], [timed('aula', 'v', '08:02', 24)]));
    expect(est.overhead('A')).toBe(6);
  });

  it('käyntiä, jolla työ kuitattiin ilman kelloa, ei käytetä', () => {
    const untimed: TaskLog = { id: 'p', date: D, taskId: 'pesula', siteId: 'A', visitId: 'v', segments: [], done: true };
    const est = buildEstimator(snap([visit('v', '08:00', '09:30')], [timed('aula', 'v', '08:02', 20), untimed]));
    expect(est.overhead('A')).toBe(0);
  });

  it('muu aika on korkeintaan 30 min', () => {
    expect(buildEstimator(snap([visit('v', '08:00', '10:00')], [timed('aula', 'v', '08:02', 20)])).overhead('A')).toBe(30);
  });

  it('useasta käynnistä käytetään alaneljännestä (puhelinaika joustaa, valmistelu ei)', () => {
    const vs = [visit('a', '08:00', '08:30'), visit('b', '09:00', '09:40'), visit('c', '10:00', '10:50'), visit('d', '11:00', '12:00')];
    const ls = vs.map((v) => timed('aula', v.id, '08:02', 20));
    ls.forEach((l, i) => (l.segments = [{ start: vs[i].start, end: vs[i].start + 20 * 60_000 }]));
    // muuta aikaa 10, 20, 30 ja 40 min → alaneljännes 17,5
    expect(buildEstimator(snap(vs, ls)).overhead('A')).toBe(17.5);
  });

  it('kellotta kuitattu lisätäppä ei estä käynnin käyttöä (aika on pohjatyön kellossa)', () => {
    const s = snap([visit('v', '08:00', '09:00')], [timed('aula', 'v', '08:02', 40)]);
    s.tasks.push({ ...task('jaks'), linkedTaskId: 'aula' });
    s.logs.push({ id: 'j', date: D, taskId: 'jaks', siteId: 'A', visitId: 'v', segments: [], done: true });
    expect(buildEstimator(s).overhead('A')).toBe(20);
  });

  it('saman viikonpäivän käynnit, kun niitä on vähintään kaksi (esim. nopeampi perjantai)', () => {
    const at = (date: string, id: string, from: string, to: string, min: number) => ({
      v: { id, date, siteId: 'A', start: atTime(date, from), end: atTime(date, to) } as Visit,
      l: { ...timed('aula', id, from, min), date, segments: [{ start: atTime(date, from), end: atTime(date, from) + min * 60_000 }] } as TaskLog,
    });
    // ma 30 min muuta aikaa (kahtena viikkona), pe 2 ja 4 min
    const rows = [at('2026-11-30', 'a', '08:00', '09:00', 30), at(D, 'b', '08:00', '09:00', 30), at('2026-12-04', 'c', '08:00', '08:22', 20), at('2026-12-11', 'd', '08:00', '08:24', 20)];
    const est = buildEstimator(snap(rows.map((r) => r.v), rows.map((r) => r.l)));
    expect(est.overhead('A', '2026-12-18')).toBeCloseTo(2.5);
    expect(est.overhead('A', '2026-12-14')).toBe(30);
    // tiistaina ei omia käyntejä: kaikki käynnit
    expect(est.overhead('A', '2026-12-15')).toBeCloseTo(3.5);
  });
});

describe('plussan kesto kellotetusta kierroksesta', () => {
  const porras: Task = { ...task('porras'), frequency: { type: 'weekly', times: 3 } };
  const plus: Task = { ...task('plus'), frequency: { type: 'interval', days: 30 }, linkedTaskId: 'porras', soft: true, estimateMin: 30 };
  const round = (date: string, min: number): TaskLog => ({
    id: `p-${date}`,
    date,
    taskId: 'porras',
    siteId: 'A',
    segments: [{ start: atTime(date, '08:00'), end: atTime(date, '08:00') + min * 60_000 }],
    done: true,
    doneAt: atTime(date, '08:00') + min * 60_000,
  });
  const logs = [
    round('2026-11-30', 36),
    round('2026-12-02', 38),
    round('2026-12-04', 40),
    round('2026-12-07', 70), // plus-kierros
    { id: 'plus-7', date: '2026-12-07', taskId: 'plus', siteId: 'A', segments: [], done: true } as TaskLog,
  ];
  const est = buildEstimator({ ...snap([], logs), tasks: [porras, plus] });

  it('plussan kesto = plus-kierros − tavallinen kierros', () => {
    expect(est.typical('plus')).toBe(32);
  });

  it('plus-kierros ei nosta tavallisen kierroksen arviota', () => {
    expect(est.typical('porras')).toBe(38);
  });

  it('ilman kellotettua plus-kierrosta käytetään kirjattua arviota', () => {
    const e = buildEstimator({ ...snap([], logs.slice(0, 3)), tasks: [porras, plus] });
    expect(e.typical('plus')).toBe(30);
  });
});

describe('jaksottainen pesula lisätäppänä', () => {
  const pesula: Task = task('pesula');
  const jakso: Task = { ...task('jakso'), frequency: { type: 'monthly', everyMonths: 2, anchorMonth: 12 }, linkedTaskId: 'pesula', estimateMin: 30 };
  const round = (date: string, min: number): TaskLog => ({
    id: `pe-${date}`,
    date,
    taskId: 'pesula',
    siteId: 'A',
    segments: [{ start: atTime(date, '09:00'), end: atTime(date, '09:00') + min * 60_000 }],
    done: true,
    doneAt: atTime(date, '09:00') + min * 60_000,
  });
  const base = [round('2026-11-18', 15), round('2026-11-25', 17), round('2026-12-02', 16)];

  it('kesto = pesula jaksottaisen kanssa − tavallinen pesula', () => {
    const logs = [...base, round('2026-12-09', 40), { id: 'j', date: '2026-12-09', taskId: 'jakso', siteId: 'A', segments: [], done: true } as TaskLog];
    const est = buildEstimator({ ...snap([], logs), tasks: [pesula, jakso] });
    expect(est.typical('jakso')).toBe(24);
    expect(est.typical('pesula')).toBe(16);
  });

  it('erikseen kellotettu jaksottainen ei sotke pesulan arviota', () => {
    const own: TaskLog = { id: 'j', date: '2026-12-09', taskId: 'jakso', siteId: 'A', segments: [{ start: atTime('2026-12-09', '10:00'), end: atTime('2026-12-09', '10:25') }], done: true };
    const est = buildEstimator({ ...snap([], [...base, round('2026-12-09', 16), own]), tasks: [pesula, jakso] });
    expect(est.typical('jakso')).toBe(25);
    expect(est.typical('pesula')).toBe(16);
  });
});

describe('siirtymä saman osoitteen talojen välillä', () => {
  it('oletus on 1 min, muuten asetusten oletus', () => {
    const s: Snapshot = {
      ...snap([], []),
      sites: [
        { id: 'A', name: 'A', order: 1, reportAs: 'T7' },
        { id: 'B', name: 'B', order: 2, reportAs: 'T7' },
        { id: 'C', name: 'C', order: 3 },
      ],
    };
    const est = buildEstimator(s);
    expect(est.travel('A', 'B')).toBe(1);
    expect(est.travel('A', 'C')).toBe(DEFAULT_SETTINGS.defaultTravelMin);
  });
});
