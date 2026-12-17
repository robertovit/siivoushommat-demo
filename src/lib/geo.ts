// Karttalaskut: polylinen purku, kohteiden väliset kävelyreitit ja yksinkertainen projektio.
import { WALK_PATHS } from '../data/paths';

export type LatLon = [number, number];

/** Purkaa Googlen polyline-muodon (tarkkuus 1e-5) koordinaattilistaksi. */
export function decodePolyline(s: string): LatLon[] {
  const out: LatLon[] = [];
  let i = 0;
  let lat = 0;
  let lon = 0;
  const next = () => {
    let result = 0;
    let shift = 0;
    let b: number;
    do {
      b = s.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && i < s.length);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < s.length) {
    lat += next();
    lon += next();
    out.push([lat / 1e5, lon / 1e5]);
  }
  return out;
}

const decoded = new Map<string, LatLon[]>();
function decodedPath(key: string): LatLon[] | undefined {
  if (!WALK_PATHS[key]) return undefined;
  let p = decoded.get(key);
  if (!p) {
    p = decodePolyline(WALK_PATHS[key][1]);
    decoded.set(key, p);
  }
  return p;
}

/** Kävelyreitti kahden kohteen välillä nimien perusteella, tai null, jos sitä ei ole tallennettu. */
export function walkPath(from: string, to: string): LatLon[] | null {
  const fwd = decodedPath(`${from}|${to}`);
  if (fwd) return fwd;
  const back = decodedPath(`${to}|${from}`);
  return back ? [...back].reverse() : null;
}

/** Kaikki tallennetut reitit (taustan katuverkoksi). */
export function allWalkPaths(): LatLon[][] {
  return Object.keys(WALK_PATHS).map((k) => decodedPath(k)!);
}

export interface Projection {
  (p: LatLon): [number, number];
}

/**
 * Sovittaa pisteet laatikkoon w × h (marginaali pad). Pituusaste skaalataan leveysasteen kosinilla,
 * jotta mittakaava on sama molempiin suuntiin.
 */
export function fitProjection(points: LatLon[], w: number, h: number, pad: number): Projection {
  if (points.length === 0) return () => [w / 2, h / 2];
  const lats = points.map((p) => p[0]);
  const lons = points.map((p) => p[1]);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const k = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const dx = Math.max((maxLon - minLon) * k, 1e-4);
  const dy = Math.max(maxLat - minLat, 1e-4);
  const scale = Math.min((w - 2 * pad) / dx, (h - 2 * pad) / dy);
  const cx = (minLon + maxLon) / 2;
  const cy = (minLat + maxLat) / 2;
  return ([lat, lon]) => [w / 2 + (lon - cx) * k * scale, h / 2 - (lat - cy) * scale];
}

/** Levittää liian lähekkäiset pisteet (esim. saman pihan talot) erilleen, ettei numerot mene päällekkäin. */
export function spread(points: [number, number][], minDist: number): [number, number][] {
  const p = points.map(([x, y]) => [x, y] as [number, number]);
  for (let iter = 0; iter < 20; iter++) {
    let moved = false;
    for (let i = 0; i < p.length; i++) {
      for (let j = i + 1; j < p.length; j++) {
        let dx = p[j][0] - p[i][0];
        let dy = p[j][1] - p[i][1];
        let d = Math.hypot(dx, dy);
        if (d >= minDist) continue;
        if (d < 0.01) {
          // täsmälleen sama paikka: siirretään vaakasuunnassa
          dx = 1;
          dy = 0;
          d = 1;
        }
        const push = (minDist - d) / 2;
        p[i][0] -= (dx / d) * push;
        p[i][1] -= (dy / d) * push;
        p[j][0] += (dx / d) * push;
        p[j][1] += (dy / d) * push;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return p;
}

/** Kartan näkymä: skaala k ja siirto (tx, ty) pikseleinä perusprojektion päälle. */
export interface MapView {
  k: number;
  tx: number;
  ty: number;
}

export const MAP_VIEW_HOME: MapView = { k: 1, tx: 0, ty: 0 };
export const MAP_MIN_K = 0.6;
export const MAP_MAX_K = 6;

/** Zoomaa kertoimella f niin, että piste (cx, cy) pysyy paikallaan ruudulla. */
export function zoomAt(v: MapView, f: number, cx: number, cy: number): MapView {
  const k = Math.min(MAP_MAX_K, Math.max(MAP_MIN_K, v.k * f));
  const r = k / v.k;
  return { k, tx: cx - (cx - v.tx) * r, ty: cy - (cy - v.ty) * r };
}

/** Perusprojektion piste ruudulle näkymän mukaan. */
export const applyView = (v: MapView, [x, y]: [number, number]): [number, number] => [x * v.k + v.tx, y * v.k + v.ty];
