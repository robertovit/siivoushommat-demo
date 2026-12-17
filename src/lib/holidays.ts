import { addDays, toISODate } from './dates';

function easterSunday(year: number): string {
  // Anonymous Gregorian -algoritmi
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return toISODate(new Date(year, month - 1, day));
}

const cache = new Map<number, Map<string, string>>();

/** Suomen arkipyhät ja vapaapäivät, jotka voivat osua arkipäivälle. */
export function finnishHolidays(year: number): Map<string, string> {
  const hit = cache.get(year);
  if (hit) return hit;
  const easter = easterSunday(year);
  const p = (m: number, d: number) => `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  // Juhannusaatto: perjantai 19.–25.6.
  let midsummerEve = p(6, 19);
  for (let d = 19; d <= 25; d++) {
    if (new Date(year, 5, d).getDay() === 5) midsummerEve = p(6, d);
  }
  const map = new Map<string, string>([
    [p(1, 1), 'Uudenvuodenpäivä'],
    [p(1, 6), 'Loppiainen'],
    [addDays(easter, -2), 'Pitkäperjantai'],
    [addDays(easter, 1), '2. pääsiäispäivä'],
    [p(5, 1), 'Vappu'],
    [addDays(easter, 39), 'Helatorstai'],
    [midsummerEve, 'Juhannusaatto'],
    [p(12, 6), 'Itsenäisyyspäivä'],
    [p(12, 24), 'Jouluaatto'],
    [p(12, 25), 'Joulupäivä'],
    [p(12, 26), 'Tapaninpäivä'],
  ]);
  cache.set(year, map);
  return map;
}

export function holidayName(date: string): string | undefined {
  return finnishHolidays(Number(date.slice(0, 4))).get(date);
}
