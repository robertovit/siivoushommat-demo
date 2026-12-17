import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Task, type TaskLog, type Visit } from '../db/schema';
import type { Snapshot } from './context';
import { daySummary } from './daySummary';

const at = (date: string, hhmm: string) => {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(y, mo - 1, d, h, m).getTime();
};
const PREV = '2026-12-07';
const D = '2026-12-14';
const task = (id: string, siteId: string, estimateMin: number): Task => ({
  id,
  siteId,
  name: id.toUpperCase(),
  frequency: { type: 'weekly', times: 1 },
  preferredDays: [1],
  allowedDays: [1],
  holidayPolicy: 'skip',
  estimateMin,
  active: true,
  order: 0,
});
const visit = (id: string, date: string, siteId: string, a: string, b: string): Visit => ({ id, date, siteId, start: at(date, a), end: at(date, b) });
const log = (id: string, date: string, taskId: string, siteId: string, visitId: string, seg?: [string, string]): TaskLog => ({
  id,
  date,
  taskId,
  siteId,
  visitId,
  segments: seg ? [{ start: at(date, seg[0]), end: at(date, seg[1]) }] : [],
  done: true,
});

const snap: Snapshot = {
  settings: DEFAULT_SETTINGS,
  sites: [],
  tasks: [task('t1', 'a', 30), task('t2', 'b', 15)],
  logs: [
    // Edellinen viikko: t1 kesti 40 min, käynnin muu aika 10 min
    log('p1', PREV, 't1', 'a', 'pv', ['8:05', '8:45']),
    // Tänään: t1 50 min, t2 kuitattu ilman kelloa
    log('l1', D, 't1', 'a', 'v1', ['7:15', '8:05']),
    log('l2', D, 't2', 'b', 'v2'),
  ],
  visits: [visit('pv', PREV, 'a', '8:00', '8:50'), visit('v1', D, 'a', '7:10', '8:10'), visit('v2', D, 'b', '9:00', '9:20')],
  days: [
    { date: PREV, start: at(PREV, '7:00'), end: at(PREV, '15:00'), pauses: [] },
    { date: D, start: at(D, '7:00'), end: at(D, '15:30'), pauses: [{ type: 'lunch', start: at(D, '11:00'), end: at(D, '11:30') }] },
  ],
  extras: [],
};

describe('daySummary', () => {
  const s = daySummary(snap, D, at(D, '16:00'))!;

  it('laskee ylityön ja viikon pankin', () => {
    expect(s.workedMin).toBe(510);
    expect(s.overtimeMin).toBe(30);
    expect(s.normalEnd).toBe(at(D, '15:00'));
    expect(s.bankMin).toBe(30);
    expect(s.bankAffectsTomorrow).toBe(true);
    expect(s.doneCount).toBe(2);
  });

  it('vertaa kohteen aikaa aiempien päivien kellotuksiin', () => {
    expect(s.sites.map((x) => x.siteId)).toEqual(['a', 'b']);
    // a: arvio 40 + muu aika 10 = 50, toteutui 60
    expect(s.sites[0]).toMatchObject({ tasks: ['T1'], actualMin: 60, expectedMin: 50 });
    // b: ei historiaa, joten työn oma arvio 15 min
    expect(s.sites[1]).toMatchObject({ tasks: ['T2'], actualMin: 20, expectedMin: 15 });
  });

  it('poissaolo ei ole ylityötä', () => {
    const away = { ...snap, days: snap.days.map((d) => (d.date === D ? { ...d, pauses: [{ type: 'away' as const, start: at(D, '12:00'), end: at(D, '12:30') }] } : d)) };
    const x = daySummary(away, D, at(D, '16:00'))!;
    expect(x.overtimeMin).toBe(0);
    expect(x.normalEnd).toBe(at(D, '15:30'));
  });

  it('perjantain pankki ei siirry seuraavalle viikolle', () => {
    expect(daySummary({ ...snap, days: [], visits: [visit('v', '2026-12-18', 'a', '7:00', '8:00')] }, '2026-12-18', at('2026-12-18', '16:00'))!.bankAffectsTomorrow).toBe(false);
  });
});
