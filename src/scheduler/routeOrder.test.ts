import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type TaskLog, type Visit, type WorkDay } from '../db/schema';
import { buildSeed } from '../db/seed';
import { SEED_SITES } from '../data/seed';
import { MIN, addDays, atTime } from '../lib/dates';
import type { Snapshot } from './context';
import { commuteMeters } from './geo';
import { planDay } from './planDay';

// Roope 17.12.2026: reitti ei saa poukkoilla. Lähekkäiset kohteet peräkkäin, ja päivä alkaa tai päättyy
// mahdollisimman lähellä Sorvarinkatua (sieltä tullaan ratikalla tai kävellen). Yleensä A→B.

const { sites, tasks } = buildSeed(SEED_SITES);
const site = (name: string) => sites.find((s) => s.name === name)!;
const task = (siteName: string, name: string) => tasks.find((t) => t.siteId === site(siteName).id && t.name === name)!;
const AULA_SITES = ['Kisällinkatu 3 B', 'Valssikatu 2 A-C', 'Valssikatu 2 D-E', 'Valssikatu 7 A-B', 'Valssikatu 7 C-D', 'Kisällinkatu 9', 'Lastupolku 4'];

function log(siteName: string, name: string, date: string, at = '08:00', min = 20): TaskLog {
  const t = task(siteName, name);
  const start = atTime(date, at);
  return { id: `${t.id}-${date}`, date, taskId: t.id, siteId: t.siteId, segments: [{ start, end: start + min * MIN }], done: true, doneAt: start + min * MIN };
}

/** Viikko 51/2026 (ma 14.12.) torstaiaamuun asti: aulat ma ja ke, pesulat ti, Sorvarinkatu ti, kierrokset ke */
function weekLogs(): TaskLog[] {
  const logs: TaskLog[] = [];
  for (const s of AULA_SITES) logs.push(log(s, 'Aula', '2026-12-14'), log(s, 'Pesula ja kuivaushuone', '2026-12-15'));
  for (const s of ['Kaakelipolku 1', 'Nuppikuja 1'])
    for (const d of ['2026-12-14', '2026-12-16']) logs.push(log(s, 'Aula', d), log(s, 'Porrashuoneet ylhäältä alas', d));
  logs.push(log('Kaakelipolku 1', 'Pesulan siivous', '2026-12-16'), log('Nuppikuja 1', 'Irtaimistovarastojen siivous', '2026-12-16'));
  for (const s of ['Valssikatu 2 A-C', 'Valssikatu 7 A-B', 'Kisällinkatu 9']) logs.push(log(s, 'Aula', '2026-12-16'));
  for (const s of ['Valssikatu 2 D-E', 'Valssikatu 7 C-D', 'Lastupolku 4']) logs.push(log(s, 'Porrashuoneet ylhäältä alas', '2026-12-16'));
  logs.push(log('Sorvarinkatu 66', 'Porrashuoneet ylhäältä alas', '2026-12-15'), log('Sorvarinkatu 66', 'Kuivaushuone', '2026-12-15'));
  return logs;
}

const snap = (logs: TaskLog[], visits: Visit[] = [], days: WorkDay[] = []): Snapshot => ({
  settings: DEFAULT_SETTINGS,
  sites,
  tasks,
  logs,
  visits,
  days,
  extras: [],
});
const names = (p: ReturnType<typeof planDay>) => p.stops.map((s) => s.siteName);
const commute = (name: string) => commuteMeters(site(name))!;
/** "Lähellä Sorvarinkatua": kävelymatka kadulle alle tämän (m) */
const NEAR = 150;

describe('päivän reitti ei poukkoile', () => {
  it('torstai 17.12.: Sorvarinkatu reitin päässä, lounaan nurkan kolmikko peräkkäin', () => {
    const THU = '2026-12-17';
    const logs = [...weekLogs(), log('Kisällinkatu 3 B', 'Porrashuoneet ylhäältä alas', THU, '07:10', 100)];
    const visits: Visit[] = [{ id: 'v1', date: THU, siteId: site('Kisällinkatu 3 B').id, start: atTime(THU, '07:07'), end: atTime(THU, '09:05') }];
    const plan = planDay(snap(logs, visits, [{ date: THU, start: atTime(THU, '07:07'), pauses: [] }]), THU, atTime(THU, '09:12'));
    const order = names(plan);
    // Tämän päivän kuvakaappauksessa: Lastupolku → Kisällinkatu 9 → Sorvarinkatu → Valssikatu 2 → Valssikatu 7.
    // Nyt Sorvarinkatu on reitin päässä (ei käyntiä idässä kesken päivän), ja lounaan nurkan kolmikko
    // (Valssikatu 7 A-B, C-D ja Lastupolku) sekä Valssikatu 2:n talot ovat peräkkäin.
    expect([0, order.length - 1]).toContain(order.indexOf('Sorvarinkatu 66'));
    const corner = ['Valssikatu 7 A-B', 'Valssikatu 7 C-D', 'Lastupolku 4'].map((n) => order.indexOf(n)).sort((a, b) => a - b);
    expect(corner[2] - corner[0]).toBe(2);
    expect(Math.abs(order.indexOf('Valssikatu 2 A-C') - order.indexOf('Valssikatu 2 D-E'))).toBe(1);
    // Lounas matkan varrella (Kisällinkatu 9 tai Valssikatu 7 C-D), ei sivupolkua
    expect(plan.stops.find((s) => s.lunch)?.siteName).toMatch(/Kisällinkatu 9|Valssikatu 7 C-D/);
  });

  it('opittu poukkoileva järjestys ei pakota samaa reittiä', () => {
    const THU = '2026-12-17';
    // Kuutena aiempana torstaina kuljettu kuvakaappauksen reitti: 3B → Lastupolku → Kisällinkatu 9 → Sorvarinkatu → Valssikatu 2 → Valssikatu 7
    const zigzag = ['Kisällinkatu 3 B', 'Lastupolku 4', 'Kisällinkatu 9', 'Sorvarinkatu 66', 'Valssikatu 2 A-C', 'Valssikatu 2 D-E', 'Valssikatu 7 A-B', 'Valssikatu 7 C-D'];
    const visits: Visit[] = [];
    for (let w = 1; w <= 6; w++) {
      const d = addDays(THU, -7 * w);
      zigzag.forEach((n, k) => visits.push({ id: `${d}-${k}`, date: d, siteId: site(n).id, start: atTime(d, '07:00') + k * 50 * MIN, end: atTime(d, '07:40') + k * 50 * MIN }));
    }
    visits.push({ id: 'v1', date: THU, siteId: site('Kisällinkatu 3 B').id, start: atTime(THU, '07:07'), end: atTime(THU, '09:05') });
    const logs = [...weekLogs(), log('Kisällinkatu 3 B', 'Porrashuoneet ylhäältä alas', THU, '07:10', 100)];
    const plan = planDay(snap(logs, visits, [{ date: THU, start: atTime(THU, '07:07'), pauses: [] }]), THU, atTime(THU, '09:12'));
    const order = names(plan);
    // Lastupolku ja Valssikatu 7 vierekkäin, Valssikatu 2:n talot vierekkäin
    expect(Math.abs(order.indexOf('Lastupolku 4') - order.indexOf('Valssikatu 7 A-B'))).toBeLessThanOrEqual(2);
    expect(Math.abs(order.indexOf('Valssikatu 2 A-C') - order.indexOf('Valssikatu 2 D-E'))).toBe(1);
    // Sorvarinkatu ei ole keskellä reittiä (itään ja takaisin)
    expect([0, order.length - 1]).toContain(order.indexOf('Sorvarinkatu 66'));
  });

  it('alkamaton päivä alkaa tai päättyy Sorvarinkadun lähellä', () => {
    const s = snap([]);
    for (const d of ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15']) {
      const order = names(planDay(s, d, atTime(d, '06:50')));
      expect(Math.min(commute(order[0]), commute(order[order.length - 1])), d).toBeLessThan(NEAR);
    }
  });

  it('perjantai alkaa Lastupolulta (pyykit 7–9) ja kävelee takaisin kohti Sorvarinkatua', () => {
    const FRI = '2027-01-15';
    const order = names(planDay(snap([]), FRI, atTime(FRI, '06:50')));
    expect(order[0]).toBe('Lastupolku 4');
    expect(commute(order[order.length - 1])).toBeLessThan(NEAR);
    // Etäisyys kadusta pienenee reitin aikana kokonaisuutena: Valssikatu 7 ennen Valssikatu 2:ta ja Kisällinkatu 3 B:tä
    expect(order.indexOf('Valssikatu 7 A-B')).toBeLessThan(order.indexOf('Valssikatu 2 A-C'));
    expect(order.indexOf('Valssikatu 2 A-C')).toBeLessThan(order.indexOf('Kisällinkatu 3 B'));
  });
});
