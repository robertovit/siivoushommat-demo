import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Task, type Visit } from '../db/schema';
import { addDays, atTime } from '../lib/dates';
import type { Snapshot } from './context';
import { learnOrder } from './order';
import { planDay } from './planDay';

const sites = ['A', 'B', 'C', 'D'].map((id, i) => ({ id, name: `Kohde ${id}`, order: i + 1 }));
const task = (id: string, siteId: string): Task => ({
  id,
  siteId,
  name: id,
  frequency: { type: 'weekly', times: 1 },
  preferredDays: [3],
  allowedDays: [3],
  holidayPolicy: 'reschedule',
  estimateMin: 30,
  active: true,
  order: 0,
});
/** Päivän käynnit annetussa järjestyksessä */
const day = (date: string, order: string[]): Visit[] => order.map((siteId, i) => ({ id: `${date}-${siteId}`, date, siteId, start: atTime(date, '07:00') + i * 3_600_000 }));
const snap = (visits: Visit[]): Snapshot => ({
  settings: DEFAULT_SETTINGS,
  sites,
  tasks: sites.map((s) => task(s.id.toLowerCase(), s.id)),
  logs: [],
  visits,
  days: [],
  extras: [],
});
const WED = '2026-12-16';
/** n edellistä keskiviikkoa */
const weds = (n: number) => Array.from({ length: n }, (_, k) => addDays(WED, -7 * (k + 1)));
const route = (s: Snapshot) => planDay(s, WED, atTime(WED, '07:00')).stops.map((x) => x.siteId);

describe('opittu työjärjestys', () => {
  it('ilman historiaa reitti on tavallinen kiertojärjestys', () => {
    expect(route(snap([]))).toEqual(['A', 'B', 'C', 'D']);
    expect(learnOrder(snap([]), WED).days).toBe(0);
  });

  it('toistuva aloituskohde ja suunta opitaan saman viikonpäivän käynneistä', () => {
    const visits = weds(4).flatMap((d) => day(d, ['D', 'C', 'B', 'A']));
    const s = snap(visits);
    expect(learnOrder(s, WED).days).toBe(4);
    expect(route(s)).toEqual(['D', 'C', 'B', 'A']);
  });

  it('muiden viikonpäivien järjestys ei vaikuta', () => {
    const visits = weds(4).flatMap((d) => day(addDays(d, 1), ['D', 'C', 'B', 'A']));
    expect(route(snap(visits))).toEqual(['A', 'B', 'C', 'D']);
  });

  it('vaihteleva järjestys kumoaa itsensä, toistuva aloitus säilyy', () => {
    // Aloitus aina D:stä, muuten vuorotellen kumpaankin suuntaan
    const visits = weds(6).flatMap((d, k) => day(d, k % 2 ? ['D', 'A', 'B', 'C'] : ['D', 'C', 'B', 'A']));
    const s = snap(visits);
    const l = learnOrder(s, WED);
    expect(l.before('A', 'C')).toBe(0);
    expect(l.before('D', 'A')).toBeGreaterThan(0.9);
    expect(route(s)[0]).toBe('D');
  });

  it('eri kohteesta aloitettuna vanhaa reittiä ei pakoteta', () => {
    // Aiemmin aloitettiin A:sta ja mentiin A → B → C → D
    const visits = weds(4).flatMap((d) => day(d, ['A', 'B', 'C', 'D']));
    expect(learnOrder(snap(visits), WED, 'A').days).toBe(4);
    // Tänään aloitettiin D:stä: aiemmat päivät eivät ole samasta lähtöpaikasta
    expect(learnOrder(snap(visits), WED, 'D').days).toBe(0);
  });

  it('vähällä datalla opittu järjestys painaa vähemmän', () => {
    const one = learnOrder(snap(weds(1).flatMap((d) => day(d, ['D', 'C', 'B', 'A']))), WED);
    const six = learnOrder(snap(weds(6).flatMap((d) => day(d, ['D', 'C', 'B', 'A']))), WED);
    expect(one.before('D', 'A')).toBeLessThan(0.2);
    expect(six.before('D', 'A')).toBeGreaterThan(0.9);
  });

  it('yksi poikkeuspäivä ei käännä opittua järjestystä', () => {
    const visits = weds(5).flatMap((d, k) => day(d, k === 0 ? ['A', 'B', 'C', 'D'] : ['D', 'C', 'B', 'A']));
    expect(route(snap(visits))[0]).toBe('D');
  });
});
