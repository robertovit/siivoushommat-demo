import { MIN, addDays, weekday } from '../lib/dates';
import { activeMs } from '../lib/pauses';
import type { Snapshot } from './context';
import { type DayBreakdown, dayBreakdown } from './dayBreakdown';
import { buildEstimator } from './estimates';
import { weekBankMin, workSpanMin } from './planDay';

/** Ero arvioon, jota pienempää ei näytetä nuolena (minuutteina) */
export const SITE_DELTA_NEUTRAL_MIN = 3;

export interface SiteSummary {
  siteId: string;
  /** Kohteessa tehdyt työt (nimet) */
  tasks: string[];
  /** Käyntien kesto ilman taukoja; puuttuu, jos kohteessa ei ollut käyntiä */
  actualMin?: number;
  /** Aiempien päivien mukaan odotettu kesto: tehtyjen töiden tyypilliset kestot + käynnin tavallinen muu aika */
  expectedMin?: number;
}

export interface DaySummary {
  date: string;
  breakdown: DayBreakdown;
  /** Työaika (päivän alusta loppuun, poissaolot pois) */
  workedMin: number;
  /** Normaali työpäivä minuutteina (asetuksista) */
  spanMin: number;
  /** + = ylityötä, − = lyhyempi päivä */
  overtimeMin: number;
  /** Hetki, jolloin normaali työpäivä olisi päättynyt (poissaolot huomioiden) */
  normalEnd: number;
  /** Viikon työaikapankki tämän päivän jälkeen */
  bankMin: number;
  /** Onko samalla viikolla vielä työpäivä, jota pankki lyhentää tai pidentää */
  bankAffectsTomorrow: boolean;
  doneCount: number;
  sites: SiteSummary[];
}

/**
 * Päivän yhteenveto päivän päättyessä: päiväjana, ylityö ja kohteittain kulunut aika verrattuna
 * siihen, mitä aiempien päivien kellotusten perusteella olisi odottanut.
 */
export function daySummary(snap: Snapshot, date: string, now = Date.now()): DaySummary | undefined {
  const breakdown = dayBreakdown(snap, date, now);
  if (!breakdown) return undefined;
  const day = snap.days.find((d) => d.date === date);
  const pauses = day?.pauses ?? [];
  const awayMin = pauses.filter((p) => p.type === 'away').reduce((s, p) => s + (Math.min(p.end ?? breakdown.end, breakdown.end) - p.start) / MIN, 0);
  const workedMin = (breakdown.end - breakdown.start) / MIN - awayMin;
  const spanMin = workSpanMin(snap);

  // Vertailukohta: vain aiemmat päivät, jotta tämän päivän kellotukset eivät vaikuta omaan arvioonsa
  const est = buildEstimator({
    ...snap,
    logs: snap.logs.filter((l) => l.date < date),
    visits: snap.visits.filter((v) => v.date < date),
    extras: snap.extras.filter((x) => x.date < date),
  });

  const dayLogs = snap.logs.filter((l) => l.date === date && l.done);
  const dayExtras = snap.extras.filter((x) => x.done && x.doneAt !== undefined && x.doneAt >= breakdown.start && x.doneAt <= breakdown.end);
  const dayVisits = snap.visits.filter((v) => v.date === date).sort((a, b) => a.start - b.start);

  const siteIds: string[] = [];
  const add = (id?: string) => {
    if (id && !siteIds.includes(id)) siteIds.push(id);
  };
  for (const v of dayVisits) add(v.siteId);
  for (const l of dayLogs) add(l.siteId);
  for (const x of dayExtras) add(x.siteId);

  const taskName = (id: string) => snap.tasks.find((t) => t.id === id)?.name ?? '?';
  const sites: SiteSummary[] = siteIds.map((siteId) => {
    const logs = dayLogs.filter((l) => l.siteId === siteId);
    const extras = dayExtras.filter((x) => x.siteId === siteId);
    const visits = dayVisits.filter((v) => v.siteId === siteId);
    const tasks = [...logs.map((l) => taskName(l.taskId)), ...extras.map((x) => x.name)];
    if (!visits.length) return { siteId, tasks };
    const actualMin = visits.reduce((s, v) => s + activeMs(v.start, v.end ?? breakdown.end, pauses, breakdown.end) / MIN, 0);
    const work = logs.reduce((s, l) => s + est.typical(l.taskId, date), 0) + extras.reduce((s, x) => s + x.estimateMin, 0);
    const expectedMin = work > 0 ? work + est.overheadTypical(siteId, date) : undefined;
    return { siteId, tasks, actualMin, expectedMin };
  });

  return {
    date,
    breakdown,
    workedMin,
    spanMin,
    overtimeMin: workedMin - spanMin,
    normalEnd: breakdown.start + (spanMin + awayMin) * MIN,
    bankMin: weekBankMin(snap, addDays(date, 1), spanMin),
    bankAffectsTomorrow: weekday(date) < 5,
    doneCount: dayLogs.length + dayExtras.length,
    sites,
  };
}
