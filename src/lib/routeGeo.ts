// Päivän reitin karttageometria: kohteiden paikat, reittiosuudet ja muut kohteet.
// Yhteinen 2D- ja 3D-kartalle.
import type { Site } from '../db/schema';
import type { RouteState, RouteView } from '../scheduler/route';
import { type LatLon, walkPath } from './geo';

export interface MapStop {
  n: number;
  siteId: string;
  name: string;
  state: RouteState;
  pos: LatLon;
}

export interface RouteGeometry {
  stops: MapStop[];
  /** Osuudet kohteesta seuraavaan: tehty (yhtenäinen) tai tuleva (katkoviiva) */
  segments: { state: 'done' | 'next'; path: LatLon[] }[];
  /** Kohteet, jotka eivät ole tämän päivän reitillä; week = viikolla töitä jäljellä */
  others: { siteId: string; name: string; pos: LatLon; week: boolean }[];
}

const hasPos = (s?: Site): s is Site & { lat: number; lon: number } => s?.lat !== undefined && s?.lon !== undefined;

export function routeGeometry(sites: Site[], route: RouteView): RouteGeometry {
  const byId = new Map(sites.map((s) => [s.id, s]));
  const stops: MapStop[] = [];
  route.stops.forEach((s, i) => {
    const site = s.siteId ? byId.get(s.siteId) : undefined;
    if (hasPos(site)) stops.push({ n: i + 1, siteId: site.id, name: site.name, state: s.state, pos: [site.lat, site.lon] });
  });
  const segments: RouteGeometry['segments'] = [];
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1];
    const b = stops[i];
    segments.push({ state: b.state === 'next' ? 'next' : 'done', path: walkPath(a.name, b.name) ?? [a.pos, b.pos] });
  }
  const onRoute = new Set(stops.map((s) => s.siteId));
  const week = new Set(route.elsewhere.map((e) => e.siteId));
  const others = sites
    .filter(hasPos)
    .filter((s) => !onRoute.has(s.id))
    .map((s) => ({ siteId: s.id, name: s.name.replace(/ \(.*\)$/, ''), pos: [s.lat, s.lon] as LatLon, week: week.has(s.id) }));
  return { stops, segments, others };
}

/** Pisteet, joihin kartta rajataan: jäljellä oleva reitti, koko reitti tai kaikki kohteet. */
export function focusPoints(g: RouteGeometry): LatLon[] {
  const left = g.stops.filter((s) => s.state !== 'done');
  if (left.length >= 2) return left.map((s) => s.pos);
  if (g.stops.length >= 2) return g.stops.map((s) => s.pos);
  return [...g.stops.map((s) => s.pos), ...g.others.map((o) => o.pos)];
}
