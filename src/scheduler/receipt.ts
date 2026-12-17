import { type Task, isPlus } from '../db/schema';
import { addDays, mondayOf, parseISODate, toISODate, weekDates, weekday } from '../lib/dates';
import { buildContext, type Snapshot } from './context';
import { taskStatus } from './obligations';

/** Paperisen kuittauslistan sarakkeet (Aamu-kohteet, Kaakelipolku, Nuppikuja). */
export type ReceiptColumn = 'siivous' | 'sauna' | 'pesula' | 'varastot';

export const RECEIPT_COLUMNS: { id: ReceiptColumn; label: string }[] = [
  { id: 'siivous', label: 'Siivous tehty pvm' },
  { id: 'sauna', label: 'Saunan siivous pvm' },
  { id: 'pesula', label: 'Pesulan ja kuiv.' },
  { id: 'varastot', label: 'Irtaimisto­varastot' },
];

/** Merkki päivämäärän edessä: '·' = ylhäältä alas, '+' = plussalla (korvaa pisteen). */
export type ReceiptMark = '' | '·' | '+';

export interface ReceiptCell {
  mark: ReceiptMark;
  /** Suunniteltu, ei vielä tehty */
  planned: boolean;
}

export interface ReceiptRow {
  date: string;
  cells: Partial<Record<ReceiptColumn, ReceiptCell>>;
}

export interface ReceiptWeek {
  monday: string;
  rows: ReceiptRow[];
}

const STAIRS = /porrashuone/i;

/** Mihin paperin sarakkeeseen viikkotyö kuuluu (muut, esim. pyykinpesu, eivät ole paperilla). */
export function receiptColumn(t: Task): ReceiptColumn | null {
  if (t.frequency.type !== 'weekly') return null;
  if (/sauna/i.test(t.name)) return 'sauna';
  if (/pesula|kuivaushuone/i.test(t.name)) return 'pesula';
  if (/irtaimisto/i.test(t.name)) return 'varastot';
  if (/^aula/i.test(t.name) || STAIRS.test(t.name)) return 'siivous';
  return null;
}

/** Kohteen paperilistan sarakkeet, joille on töitä. */
export function siteColumns(snap: Snapshot, siteId: string): ReceiptColumn[] {
  const cols = new Set(snap.tasks.filter((t) => t.active && t.siteId === siteId).map(receiptColumn));
  return RECEIPT_COLUMNS.map((c) => c.id).filter((c) => cols.has(c));
}

/** Päivän merkinnät sarakkeittain (tehdyt). */
function doneCells(snap: Snapshot, siteId: string, date: string): Partial<Record<ReceiptColumn, ReceiptCell>> {
  const tasks = snap.tasks.filter((t) => t.siteId === siteId);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const doneIds = new Set(snap.logs.filter((l) => l.done && l.siteId === siteId && l.date === date).map((l) => l.taskId));
  const cells: Partial<Record<ReceiptColumn, ReceiptCell>> = {};
  for (const id of doneIds) {
    const t = byId.get(id);
    if (!t) continue;
    const col = receiptColumn(t);
    if (col) {
      const mark: ReceiptMark = col === 'siivous' && STAIRS.test(t.name) ? '·' : '';
      const prev = cells[col]?.mark ?? '';
      cells[col] = { mark: prev || mark, planned: false };
    }
  }
  // Plus korvaa pisteen: porrashuoneiden plus → siivous '+', saunan plus → sauna '+'
  for (const id of doneIds) {
    const t = byId.get(id);
    if (!t || !isPlus(t) || !t.linkedTaskId) continue;
    const base = byId.get(t.linkedTaskId);
    const col = base ? receiptColumn(base) : null;
    if (col) cells[col] = { mark: '+', planned: false };
  }
  return cells;
}

/**
 * Kohteen kuittauslista viikoittain, uusin ensin. Kuluvalle viikolle lisätään suunnitellut
 * (tavallisten päivien mukaan) vielä tekemättömät kerrat harmaina.
 */
export function receiptWeeks(snap: Snapshot, siteId: string, refDate: string, weeks: number, today: string): ReceiptWeek[] {
  const ctx = buildContext(snap);
  const result: ReceiptWeek[] = [];
  for (let w = 0; w < weeks; w++) {
    const dates = weekDates(addDays(refDate, -7 * w));
    const rowMap = new Map<string, ReceiptRow>();
    for (const d of dates) {
      const cells = doneCells(snap, siteId, d);
      if (Object.keys(cells).length) rowMap.set(d, { date: d, cells });
    }
    // Suunnitellut: kuluvan viikon tulevat tavalliset päivät tekemättömille kerroille
    if (dates[0] <= today && today <= dates[4]) {
      for (const t of snap.tasks.filter((x) => x.active && x.siteId === siteId)) {
        const col = receiptColumn(t);
        if (!col || !t.preferredDays.length) continue;
        let left = taskStatus(t, today, ctx).remaining;
        for (const d of dates) {
          if (left <= 0) break;
          if (d < today || !t.preferredDays.includes(weekday(d) as never) || !ctx.isWorkingDay(d)) continue;
          if (snap.logs.some((l) => l.done && l.taskId === t.id && l.date === d)) continue;
          const row = rowMap.get(d) ?? { date: d, cells: {} };
          if (row.cells[col]) continue; // sarakkeessa on jo merkintä (esim. porrashuoneet samana päivänä)
          row.cells[col] = { mark: '', planned: true };
          rowMap.set(d, row);
          left--;
        }
      }
    }
    result.push({ monday: dates[0], rows: [...rowMap.values()].sort((a, b) => a.date.localeCompare(b.date)) });
  }
  return result;
}

/** Kahden kuukauden takainen päivä, esim. 10.12. → 10.10. */
export function monthsBack(date: string, months: number): string {
  const d = parseISODate(date);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() - months);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return toISODate(d);
}

/**
 * Kuittauslista kuten paperilla: yksi pitkä lista vanhimmasta uusimpaan päivästä `from` alkaen,
 * rivi per päivä (sarakkeet linjassa). Kuluvan viikon suunnitellut kerrat ovat lopussa.
 */
export function receiptList(snap: Snapshot, siteId: string, from: string, refDate: string, today: string): ReceiptRow[] {
  const weeks = Math.ceil((parseISODate(refDate).getTime() - parseISODate(mondayOf(from)).getTime()) / (7 * 86_400_000)) + 1;
  return receiptWeeks(snap, siteId, refDate, weeks, today)
    .flatMap((w) => w.rows)
    .filter((r) => r.date >= from)
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Päivämäärä paperin muodossa, esim. "9.12." */
export const paperDate = (date: string) => {
  const d = parseISODate(date);
  return `${d.getDate()}.${d.getMonth() + 1}.`;
};

/** Käynnin lopun muistutus: mitä paperiin kirjoitetaan tänään, esim. "Siivous +9.12. · Pesula 9.12." */
export function receiptText(snap: Snapshot, siteId: string, date: string): string | null {
  const cells = doneCells(snap, siteId, date);
  const parts: string[] = [];
  const names: Record<ReceiptColumn, string> = { siivous: 'Siivous', sauna: 'Sauna', pesula: 'Pesula', varastot: 'Varastot' };
  for (const c of RECEIPT_COLUMNS) {
    const cell = cells[c.id];
    if (cell) parts.push(`${names[c.id]} ${cell.mark}${paperDate(date)}`);
  }
  return parts.length ? parts.join(' · ') : null;
}
