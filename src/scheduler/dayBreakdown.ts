import type { Snapshot } from './context';
import { MIN, toISODate } from '../lib/dates';

/** Päivän ajan osiot Tilastot-näkymän päiväjanaa varten. */
export type Part = 'task' | 'visit' | 'travel' | 'pause';
export const PARTS: Part[] = ['task', 'visit', 'travel', 'pause'];

export const PART_LABEL: Record<Part, string> = {
  task: 'Kellotetut tehtävät',
  visit: 'Muu aika kohteessa',
  travel: 'Siirtymät',
  pause: 'Tauot',
};

export interface Slice {
  part: Part;
  start: number;
  end: number;
  /** Siirtymälle: mistä kohteesta (puuttuu päivän alussa) */
  fromSiteId?: string;
  /** Siirtymälle: mihin kohteeseen (puuttuu päivän lopussa) */
  toSiteId?: string;
}

export interface DayBreakdown {
  date: string;
  start: number;
  end: number;
  /** Aikajärjestyksessä, peräkkäiset saman osion palat yhdistetty */
  slices: Slice[];
  /** Osioiden yhteiskestot minuutteina */
  totals: Record<Part, number>;
}

// Kun ajat menevät päällekkäin, voittaa suurempi: tauko > kellotettu työ > käynti > siirtymä
const RANK: Record<Part, number> = { travel: 0, visit: 1, task: 2, pause: 3 };

interface Span {
  part: Part;
  start: number;
  end: number;
  siteId?: string;
}

/**
 * Jakaa päivän osioihin: kellotetut tehtävät, muu aika kohteessa (käynti ilman kelloa),
 * siirtymät (käyntien välinen aika) ja tauot. Palauttaa undefined, jos päivältä ei ole kirjauksia.
 */
export function dayBreakdown(snap: Snapshot, date: string, now = Date.now()): DayBreakdown | undefined {
  const day = snap.days.find((d) => d.date === date);
  const spans: Span[] = [];
  for (const v of snap.visits) if (v.date === date) spans.push({ part: 'visit', start: v.start, end: v.end ?? now, siteId: v.siteId });
  for (const l of snap.logs) if (l.date === date) for (const s of l.segments) spans.push({ part: 'task', start: s.start, end: s.end ?? now });
  // Ilman päivän aloitusta päivän rajat päätellään käynneistä ja kellotuksista
  const start = day?.start ?? Math.min(...spans.map((s) => s.start));
  // Kesken oleva päivä päättyy nyt; aiempi lopettamatta jäänyt päivä viimeiseen kirjaukseen
  const end = day?.end ?? (day?.start && date === toISODate(new Date(now)) ? now : Math.max(...spans.map((s) => s.end)));
  // Lisätyö siirtyy päivältä toiselle, kunnes se on tehty, joten sen jaksot rajataan vain päivän aikaan
  for (const x of snap.extras) for (const s of x.segments) spans.push({ part: 'task', start: s.start, end: s.end ?? now });
  for (const p of day?.pauses ?? []) spans.push({ part: 'pause', start: p.start, end: p.end ?? now });
  if (!isFinite(start) || !isFinite(end) || end <= start) return undefined;
  const inDay = spans
    .map((s) => ({ ...s, start: Math.max(s.start, start), end: Math.min(s.end, end) }))
    .filter((s) => s.end > s.start);

  // Jaetaan päivä palasiin kaikkien alku- ja loppuhetkien kohdalta
  const cuts = [...new Set([start, end, ...inDay.flatMap((s) => [s.start, s.end])])].sort((a, b) => a - b);
  const raw: Slice[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = cuts[i];
    const b = cuts[i + 1];
    let part: Part = 'travel';
    for (const s of inDay) if (s.start <= a && s.end >= b && RANK[s.part] > RANK[part]) part = s.part;
    const prev = raw[raw.length - 1];
    if (prev && prev.part === part && prev.end === a) prev.end = b;
    else raw.push({ part, start: a, end: b });
  }

  // Siirtymälle lähtö- ja tulokohde: edellinen päättynyt ja seuraava alkava käynti
  const visits = snap.visits.filter((v) => v.date === date).sort((a, b) => a.start - b.start);
  for (const s of raw) {
    if (s.part !== 'travel') continue;
    const from = visits.filter((v) => (v.end ?? now) <= s.start).pop();
    const to = visits.find((v) => v.start >= s.end);
    if (from) s.fromSiteId = from.siteId;
    if (to) s.toSiteId = to.siteId;
  }

  const totals: Record<Part, number> = { task: 0, visit: 0, travel: 0, pause: 0 };
  for (const s of raw) totals[s.part] += (s.end - s.start) / MIN;
  return { date, start, end, slices: raw, totals };
}

/** Pisin käyntien välinen siirtymä (molemmat päät tiedossa). */
export function longestTravel(days: DayBreakdown[]): Slice | undefined {
  let best: Slice | undefined;
  for (const d of days)
    for (const s of d.slices)
      if (s.part === 'travel' && s.fromSiteId && s.toSiteId && (!best || s.end - s.start > best.end - best.start)) best = s;
  return best;
}
