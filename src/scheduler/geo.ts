// Kohteiden välinen kävelymatka reitin järjestämistä varten.
import { WALK_PATHS } from '../data/paths';
import type { Site } from '../db/schema';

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
