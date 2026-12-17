// Kohteet-näkymän päivän reitti: tehdyt käynnit + suunnitelman tulevat kohteet + viikon muut kohteet.
import { buildContext, type Snapshot } from './context';
import { buildEstimator } from './estimates';
import { taskStatus } from './obligations';
import type { DayPlan } from './planDay';

export type RouteState = 'done' | 'now' | 'next';

export interface RouteStop {
  siteId: string | null;
  name: string;
  state: RouteState;
  /** Käynnin alku (tehty) tai arvioitu alku (tuleva) */
  time: number;
  /** Arvioitu jäljellä oleva työ, min */
  remainingMin: number;
  /** Kohteessa tänään jo tehty työ, min */
  doneMin: number;
  /** Tulevat työt ja niiden arviot */
  items: { name: string; min: number }[];
  /** Tänään tehdyt työt (nimet) */
  doneNames: string[];
  lunch: boolean;
}

export interface RouteView {
  stops: RouteStop[];
  remainingMin: number;
  finishAt: number;
  /** Viikon työt kohteissa, jotka eivät ole tämän päivän reitillä */
  elsewhere: { siteId: string; name: string; min: number }[];
}

export function buildRoute(snap: Snapshot, plan: DayPlan): RouteView {
  const siteName = new Map(snap.sites.map((s) => [s.id, s.name]));
  const doneBySite = new Map<string, { min: number; names: string[] }>();
  for (const it of plan.doneItems) {
    if (!it.siteId) continue;
    const d = doneBySite.get(it.siteId) ?? { min: 0, names: [] };
    d.min += it.spentMin;
    d.names.push(it.name);
    doneBySite.set(it.siteId, d);
  }

  const upcomingIds = new Set(plan.stops.map((s) => s.siteId).filter((x): x is string => !!x));
  const stops: RouteStop[] = [];

  // Tehdyt käynnit aloitusjärjestyksessä (myös kuitatut työt ilman käyntiä)
  const visits = snap.visits.filter((v) => v.date === plan.date).sort((a, b) => a.start - b.start);
  const doneIds: string[] = [];
  for (const v of visits) if (!upcomingIds.has(v.siteId) && !doneIds.includes(v.siteId)) doneIds.push(v.siteId);
  for (const id of doneBySite.keys()) if (!upcomingIds.has(id) && !doneIds.includes(id)) doneIds.push(id);
  for (const id of doneIds) {
    const d = doneBySite.get(id);
    stops.push({
      siteId: id,
      name: siteName.get(id) ?? '?',
      state: 'done',
      time: visits.find((v) => v.siteId === id)?.start ?? 0,
      remainingMin: 0,
      doneMin: Math.round(d?.min ?? 0),
      items: [],
      doneNames: d?.names ?? [],
      lunch: false,
    });
  }

  let remainingMin = 0;
  for (const s of plan.stops) {
    const open = s.items.filter((i) => !i.done);
    const rem = open.reduce((sum, i) => sum + i.estimateMin, 0);
    remainingMin += rem;
    const d = s.siteId ? doneBySite.get(s.siteId) : undefined;
    stops.push({
      siteId: s.siteId,
      name: s.siteName,
      state: s.isCurrent ? 'now' : 'next',
      time: s.estStart,
      remainingMin: Math.round(rem),
      doneMin: Math.round((d?.min ?? 0) + open.reduce((sum, i) => sum + i.spentMin, 0)),
      items: open.map((i) => ({ name: i.name, min: Math.round(i.estimateMin) })),
      doneNames: d?.names ?? [],
      lunch: !!s.lunch,
    });
  }

  // Viikon muut kohteet: viikkotöitä jäljellä, mutta ei tämän päivän reitillä
  const ctx = buildContext(snap);
  const est = buildEstimator(snap);
  const onRoute = new Set(stops.map((s) => s.siteId));
  const elseMin = new Map<string, number>();
  for (const t of snap.tasks) {
    if (!t.active || t.frequency.type !== 'weekly' || onRoute.has(t.siteId) || !siteName.has(t.siteId)) continue;
    const st = taskStatus(t, plan.date, ctx);
    if (st.remaining <= 0 || !st.activePeriod) continue;
    elseMin.set(t.siteId, (elseMin.get(t.siteId) ?? 0) + st.remaining * est.typical(t.id));
  }
  const elsewhere = snap.sites
    .filter((s) => elseMin.has(s.id))
    .map((s) => ({ siteId: s.id, name: s.name, min: Math.round(elseMin.get(s.id)!) }));

  return { stops, remainingMin: Math.round(remainingMin), finishAt: plan.finishAt, elsewhere };
}
