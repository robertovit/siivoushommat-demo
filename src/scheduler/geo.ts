// Kohteiden välinen kävelymatka reitin järjestämistä varten.
import { WALK_PATHS } from '../data/paths';
import type { Site } from '../db/schema';
import { COMMUTE_LINE } from '../data/seed';

/** Linnuntie → kävelymatka: kadut ja pihat kiertävät */
const DETOUR = 1.3;

function haversineM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const R = 6_371_000;
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLon = (bLon - aLon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Kävelymatka metreinä: Digitransitin kävelyreitti (paths.ts), jos sellainen on,
 * muuten linnuntie kerrottuna kiertokertoimella. undefined, jos sijaintia ei tiedetä.
 */
export function walkMeters(a: Site | undefined, b: Site | undefined): number | undefined {
  if (!a || !b) return undefined;
  if (a.id === b.id) return 0;
  const path = WALK_PATHS[`${a.name}|${b.name}`] ?? WALK_PATHS[`${b.name}|${a.name}`];
  if (path) return path[0];
  if (a.lat === undefined || a.lon === undefined || b.lat === undefined || b.lon === undefined) return undefined;
  return haversineM(a.lat, a.lon, b.lat, b.lon) * DETOUR;
}

/** Etäisyys pisteestä janalle metreinä (lyhyillä matkoilla tasokoordinaatit riittävät) */
function segmentM(lat: number, lon: number, a: [number, number], b: [number, number]): number {
  const kx = 111_320 * Math.cos((lat * Math.PI) / 180);
  const ky = 110_540;
  const [px, py] = [(lon - a[1]) * kx, (lat - a[0]) * ky];
  const [dx, dy] = [(b[1] - a[1]) * kx, (b[0] - a[0]) * ky];
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
  return Math.hypot(px - t * dx, py - t * dy);
}

/**
 * Kävelymatka kohteesta työmatkan kadulle (COMMUTE_LINE, Sorvarinkatu) metreinä.
 * undefined, jos kohteen sijaintia ei tiedetä tai katua ei ole annettu.
 */
export function commuteMeters(site: Site | undefined, line: [number, number][] = COMMUTE_LINE): number | undefined {
  if (!site || site.lat === undefined || site.lon === undefined || line.length === 0) return undefined;
  if (line.length === 1) return segmentM(site.lat, site.lon, line[0], line[0]) * DETOUR;
  let best = Infinity;
  for (let i = 0; i + 1 < line.length; i++) best = Math.min(best, segmentM(site.lat, site.lon, line[i], line[i + 1]));
  return best * DETOUR;
}
