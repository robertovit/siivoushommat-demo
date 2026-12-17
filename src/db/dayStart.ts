// Työpäivän aloitusajan asetus kellonaikana (esim. sama kuin työaikajärjestelmään kirjattu aloitus).
// Puhdas funktio: laskee, mihin väliin aloitus voidaan asettaa.
import { addDays, atTime } from '../lib/dates';
import type { ExtraTask, TaskLog, Visit, WorkDay } from './schema';

export interface DayStartData {
  day?: WorkDay;
  visits: Visit[];
  logs: TaskLog[];
  extras: ExtraTask[];
}

/**
 * Aloitus voi olla aikaisintaan päivän alussa (klo 0) ja viimeistään päivän ensimmäisen kirjauksen
 * (käynti, työ, tauko) hetkellä tai nyt, koska päivä ei voi alkaa myöhemmin kuin työt sen aikana.
 */
export function dayStartBounds(data: DayStartData, date: string, now: number): { min: number; max: number } {
  const min = atTime(date, '00:00');
  const next = atTime(addDays(date, 1), '00:00');
  let max = Math.min(now, next - 1);
  const inDay = (t: number | undefined) => {
    if (t !== undefined && t >= min && t < next) max = Math.min(max, t);
  };
  for (const v of data.visits) if (v.date === date) inDay(v.start);
  for (const l of data.logs) if (l.date === date) for (const s of l.segments) inDay(s.start);
  for (const e of data.extras) for (const s of e.segments) inDay(s.start);
  for (const p of data.day?.pauses ?? []) inDay(p.start);
  inDay(data.day?.end);
  return { min, max: Math.max(min, max) };
}

/** Rajaa toivotun aloituksen sallittuun väliin. */
export function clampDayStart(data: DayStartData, date: string, wanted: number, now: number): number {
  const { min, max } = dayStartBounds(data, date, now);
  return Math.max(min, Math.min(max, wanted));
}
