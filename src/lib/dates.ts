// Päivämääräapurit. Päivät käsitellään paikallisena aikana muodossa YYYY-MM-DD.

export const MIN = 60_000;

export function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseISODate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(s: string, n: number): string {
  const d = parseISODate(s);
  d.setDate(d.getDate() + n);
  return toISODate(d);
}

/** ISO-viikonpäivä: ma = 1 … su = 7 */
export function weekday(s: string): number {
  const wd = parseISODate(s).getDay();
  return wd === 0 ? 7 : wd;
}

export function mondayOf(s: string): string {
  return addDays(s, 1 - weekday(s));
}

/** Viikon arkipäivät ma–pe */
export function weekDates(s: string): string[] {
  const mon = mondayOf(s);
  return [0, 1, 2, 3, 4].map((i) => addDays(mon, i));
}

/** Kellonaika "HH:MM" annetulle päivälle millisekunteina */
export function atTime(date: string, hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  const d = parseISODate(date);
  d.setHours(h, m, 0, 0);
  return d.getTime();
}

export function formatClock(ms: number): string {
  const d = new Date(ms);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function formatMinutes(min: number): string {
  const sign = min < 0 ? '-' : '';
  const m = Math.round(Math.abs(min));
  if (m < 60) return `${sign}${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r === 0 ? `${sign}${h} h` : `${sign}${h} h ${r} min`;
}

export const WEEKDAY_SHORT = ['', 'ma', 'ti', 'ke', 'to', 'pe', 'la', 'su'];

export function formatDateFi(s: string): string {
  const d = parseISODate(s);
  return `${WEEKDAY_SHORT[weekday(s)]} ${d.getDate()}.${d.getMonth() + 1}.`;
}

export function isoWeekNumber(s: string): number {
  const d = parseISODate(addDays(s, 4 - weekday(s))); // torstai
  const yearStart = new Date(d.getFullYear(), 0, 1);
  return Math.floor((d.getTime() - yearStart.getTime()) / 86_400_000 / 7) + 1;
}
