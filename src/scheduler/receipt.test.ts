import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Task, type TaskLog, type Weekday } from '../db/schema';
import type { Snapshot } from './context';
import { monthsBack, receiptColumn, receiptList, receiptText, receiptWeeks, siteColumns } from './receipt';

const weekly = (id: string, name: string, times: number, days: Weekday[] = [], p: Partial<Task> = {}): Task => ({
  id,
  siteId: 'M',
  name,
  frequency: { type: 'weekly', times },
  preferredDays: days,
  allowedDays: [1, 2, 3, 4, 5],
  holidayPolicy: times >= 2 ? 'skip' : 'reschedule',
  estimateMin: 20,
  active: true,
  order: 0,
  ...p,
});
const plus = (id: string, base: string): Task => ({ ...weekly(id, `${base} (plus)`, 1), frequency: { type: 'interval', days: 30 }, linkedTaskId: base, soft: true });
const done = (taskId: string, date: string): TaskLog => ({ id: `${taskId}-${date}`, date, taskId, siteId: 'M', segments: [], done: true });

const tasks = [
  weekly('aula', 'Aula', 2, [1, 3, 5]),
  weekly('porras', 'Porrashuoneet ylhäältä alas', 1),
  plus('plus', 'porras'),
  weekly('pesula', 'Pesula ja kuivaushuone', 1),
  weekly('sauna', 'Sauna', 1, [4], { allowedDays: [4, 5] }),
  plus('splus', 'sauna'),
  weekly('pyykki', 'Pyykinpesu', 1, [5]),
];
const snap = (logs: TaskLog[]): Snapshot => ({
  settings: DEFAULT_SETTINGS,
  sites: [{ id: 'M', name: 'Lastupolku 4', order: 1 }],
  tasks,
  logs,
  visits: [],
  days: [],
  extras: [],
});

describe('kuittauslista', () => {
  it('sarakkeet: aula ja porrashuoneet → siivous, sauna, pesula; pyykinpesu ei paperilla', () => {
    expect(tasks.map(receiptColumn)).toEqual(['siivous', 'siivous', null, 'pesula', 'sauna', null, null]);
    expect(siteColumns(snap([]), 'M')).toEqual(['siivous', 'sauna', 'pesula']);
  });

  it('piste = ylhäältä alas, plus korvaa pisteen; saunan plus samoin', () => {
    const s = snap([done('aula', '2026-11-30'), done('porras', '2026-12-02'), done('pesula', '2026-12-01'), done('sauna', '2026-12-04'), done('splus', '2026-12-04'), done('porras', '2026-12-09'), done('plus', '2026-12-09')]);
    const [w50, w49] = receiptWeeks(s, 'M', '2026-12-09', 2, '2026-12-20');
    expect(w49.rows.map((r) => [r.date, r.cells.siivous?.mark, r.cells.sauna?.mark, r.cells.pesula?.mark])).toEqual([
      ['2026-11-30', '', undefined, undefined],
      ['2026-12-01', undefined, undefined, ''],
      ['2026-12-02', '·', undefined, undefined],
      ['2026-12-04', undefined, '+', undefined],
    ]);
    expect(w50.rows[0]).toMatchObject({ date: '2026-12-09', cells: { siivous: { mark: '+', planned: false } } });
  });

  it('kuluvalla viikolla suunnitellut tekemättömät harmaina', () => {
    // ke 9.12.: aula ma tehty, porrashuoneet ke → aulan toinen kerta pe, sauna to
    const s = snap([done('aula', '2026-12-07'), done('porras', '2026-12-09')]);
    const [w] = receiptWeeks(s, 'M', '2026-12-09', 1, '2026-12-09');
    expect(w.rows.map((r) => [r.date, Object.entries(r.cells).map(([c, v]) => `${c}:${v!.mark}${v!.planned ? '?' : ''}`).join(',')])).toEqual([
      ['2026-12-07', 'siivous:'],
      ['2026-12-09', 'siivous:·'],
      ['2026-12-10', 'sauna:?'],
      ['2026-12-11', 'siivous:?'],
    ]);
  });

  it('viikoittaiset irtaimistovarastot omaan sarakkeeseensa (Nuppikuja), kuukausittaiset eivät', () => {
    const varastot = weekly('var', 'Irtaimistovarastojen siivous', 1);
    expect(receiptColumn(varastot)).toBe('varastot');
    expect(receiptColumn({ ...varastot, frequency: { type: 'monthly', everyMonths: 1 } } as Task)).toBeNull();
    const s: Snapshot = { ...snap([done('porras', '2026-12-09'), done('var', '2026-12-09')]), tasks: [weekly('porras', 'Porrashuoneet ylhäältä alas', 3), varastot] };
    expect(siteColumns(s, 'M')).toEqual(['siivous', 'varastot']);
    expect(receiptText(s, 'M', '2026-12-09')).toBe('Siivous ·9.12. · Varastot 9.12.');
  });

  it('käynnin lopun muistutus', () => {
    const s = snap([done('aula', '2026-12-09'), done('porras', '2026-12-09'), done('plus', '2026-12-09'), done('pesula', '2026-12-09'), done('pyykki', '2026-12-09')]);
    expect(receiptText(s, 'M', '2026-12-09')).toBe('Siivous +9.12. · Pesula 9.12.');
    expect(receiptText(snap([]), 'M', '2026-12-09')).toBeNull();
  });
});

describe('kuittauslista yhtenä listana', () => {
  it('2 kk taaksepäin, kuun lopun päivä rajataan', () => {
    expect(monthsBack('2026-12-10', 2)).toBe('2026-10-10');
    expect(monthsBack('2026-12-31', 2)).toBe('2026-10-31');
    expect(monthsBack('2026-04-30', 2)).toBe('2026-02-28');
    expect(monthsBack('2026-01-15', 2)).toBe('2025-11-15');
  });

  it('rivi per päivä vanhimmasta uusimpaan, suunnitellut lopussa', () => {
    const s = snap([done('aula', '2026-10-05'), done('aula', '2026-10-12'), done('pesula', '2026-10-13'), done('porras', '2026-11-25'), done('plus', '2026-11-25'), done('pesula', '2026-11-25'), done('aula', '2026-12-07'), done('porras', '2026-12-09')]);
    const rows = receiptList(s, 'M', '2026-10-10', '2026-12-09', '2026-12-09');
    expect(rows.map((r) => [r.date.slice(5), Object.entries(r.cells).map(([c, v]) => `${c}:${v!.mark}${v!.planned ? '?' : ''}`).join(',')])).toEqual([
      ['10-12', 'siivous:'],
      ['10-13', 'pesula:'],
      ['11-25', 'siivous:+,pesula:'],
      ['12-07', 'siivous:'],
      ['12-09', 'siivous:·'],
      ['12-10', 'sauna:?'],
      ['12-11', 'siivous:?'],
    ]);
  });
});
