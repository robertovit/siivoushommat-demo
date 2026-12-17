// 3D-kartta (MapLibre + OpenFreeMap): OpenStreetMapin talot kerroskorkeuksineen, päällä päivän reitti.
// Ladataan laiskasti vasta, kun kartta näytetään. Jos kartta ei käynnisty (ei WebGL:ää tai verkkoa
// eikä välimuistia), onFail palauttaa 2D-kartan.
import maplibregl, { type GeoJSONSourceSpecification, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import type { LatLon } from '../lib/geo';
import { type RouteGeometry, focusPoints } from '../lib/routeGeo';
import { isDarkNow, onThemeChange } from '../lib/theme';

const TILES = 'https://tiles.openfreemap.org';
const PITCH = 58;
const BEARING = -8;
/** Koko reitin näkymässä ei loitonneta tätä kauemmas, jotta talot näkyvät */
// Talot häivytetään pois, kun kartta on zoomattu kauas (renderöinti ei jaksa niitä siellä)
const BLD_FADE_FROM = 13.6;
const BLD_FADE_TO = 14.4;

interface Palette {
  bg: string;
  park: string;
  water: string;
  road: string;
  casing: string;
  bld: string;
  bldTop: string;
  label: string;
  halo: string;
  done: string;
  next: string;
}

function palette(dark: boolean): Palette {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fb: string) => css.getPropertyValue(name).trim() || fb;
  return dark
    ? { bg: v('--map-bg', '#0A2B55'), park: '#0E3360', water: '#0B3A6B', road: v('--map-street', '#1C4475'), casing: v('--map-casing', '#143760'), bld: '#2A527F', bldTop: '#355F8E', label: v('--muted', '#9FB3CB'), halo: v('--map-bg', '#0A2B55'), done: v('--brand', '#00AEEA'), next: v('--run', '#00AEEA') }
    : { bg: '#EEF1F4', park: '#DCE8DA', water: '#C3DCEC', road: '#FFFFFF', casing: '#D3DAE2', bld: '#E2E6EB', bldTop: '#F0F2F5', label: v('--muted', '#56657A'), halo: '#FFFFFF', done: v('--brand', '#001C43'), next: v('--run', '#00AEEA') };
}

const toLngLat = ([lat, lon]: LatLon): [number, number] => [lon, lat];

function routeGeoJSON(g: RouteGeometry): GeoJSONSourceSpecification['data'] {
  return {
    type: 'FeatureCollection',
    features: g.segments.map((s) => ({ type: 'Feature', properties: { state: s.state }, geometry: { type: 'LineString', coordinates: s.path.map(toLngLat) } })),
  };
}

function buildStyle(p: Palette, g: RouteGeometry): StyleSpecification {
  const roadWidth = (major: number, minor: number, other: number) =>
    ['interpolate', ['linear'], ['zoom'], 13, 1, 17, ['match', ['get', 'class'], ['primary', 'secondary', 'tertiary'], major, ['minor', 'service'], minor, other]] as never;
  return {
    version: 8,
    glyphs: `${TILES}/fonts/{fontstack}/{range}.pbf`,
    sources: {
      omt: { type: 'vector', url: `${TILES}/planet` },
      route: { type: 'geojson', data: routeGeoJSON(g) },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': p.bg } },
      { id: 'landcover', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: ['in', 'class', 'grass', 'wood'], paint: { 'fill-color': p.park } },
      { id: 'park', type: 'fill', source: 'omt', 'source-layer': 'park', paint: { 'fill-color': p.park } },
      { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': p.water } },
      { id: 'casing', type: 'line', source: 'omt', 'source-layer': 'transportation', filter: ['!in', 'class', 'rail', 'transit'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': p.casing, 'line-width': roadWidth(16, 10, 6) } },
      { id: 'road', type: 'line', source: 'omt', 'source-layer': 'transportation', filter: ['!in', 'class', 'rail', 'transit'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': p.road, 'line-width': roadWidth(13, 8, 4) } },
      { id: 'route-done', type: 'line', source: 'route', filter: ['==', 'state', 'done'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': p.done, 'line-width': 5 } },
      { id: 'route-next', type: 'line', source: 'route', filter: ['==', 'state', 'next'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': p.next, 'line-width': 5, 'line-dasharray': [1.6, 1.3] } },
      { id: 'road-name', type: 'symbol', source: 'omt', 'source-layer': 'transportation_name', layout: { 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 11 }, paint: { 'text-color': p.label, 'text-halo-color': p.halo, 'text-halo-width': 1.5 } },
      {
        id: 'building',
        type: 'fill-extrusion',
        source: 'omt',
        'source-layer': 'building',
        minzoom: 13,
        paint: {
          'fill-extrusion-color': ['interpolate', ['linear'], ['get', 'render_height'], 0, p.bld, 30, p.bldTop],
          'fill-extrusion-height': ['get', 'render_height'],
          'fill-extrusion-base': ['get', 'render_min_height'],
          'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], BLD_FADE_FROM, 0, BLD_FADE_TO, 0.92],
        },
      },
    ],
  };
}

function markerEl(className: string, text = ''): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  el.textContent = text;
  return el;
}

export default function Map3D({ geo, topInset, bottomInset, onFail, onSwitch2d }: { geo: RouteGeometry; topInset: number; bottomInset: number; onFail: () => void; onSwitch2d: () => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const geoRef = useRef(geo);
  geoRef.current = geo;
  const failRef = useRef(onFail);
  failRef.current = onFail;
  const [dark, setDark] = useState(isDarkNow);
  const [close, setClose] = useState(false);

  useEffect(() => onThemeChange(() => setDark(isDarkNow())), []);

  const nowStop = () => {
    const g = geoRef.current;
    return g.stops.find((s) => s.state === 'now') ?? g.stops.find((s) => s.state === 'next');
  };

  // Näkyvä alue: yläreunan sirun ja alhaalla kurkistavan paneelin (ja Lähikuva-napin) väli.
  // Kartan keskipiste asetetaan tämän alueen keskelle, jolloin zoomaus ja kallistus kääntyvät sen ympäri.
  const pad = { top: topInset + 16, bottom: bottomInset + 56, left: 24, right: 24 };

  // Koko jäljellä oleva reitti: lähdetään läheltä ja zoomataan ulos, kunnes kaikki kohteet mahtuvat.
  // Kauempana talot häipyvät pois (BLD_FADE_FROM), joten pitkäkin reitti mahtuu ruutuun.
  const showRoute = (map: maplibregl.Map) => {
    const pts = focusPoints(geoRef.current);
    if (pts.length === 0) return;
    const b = new maplibregl.LngLatBounds();
    for (const p of pts) b.extend(toLngLat(p));
    map.jumpTo({ center: b.getCenter(), zoom: 16.8, pitch: PITCH, bearing: BEARING, padding: pad });
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    const fits = () =>
      pts.every((p) => {
        const q = map.project(toLngLat(p));
        return q.x >= pad.left && q.x <= w - pad.right && q.y >= pad.top && q.y <= h - pad.bottom;
      });
    for (let z = 16.8; z > 10 && !fits(); z -= 0.1) map.jumpTo({ zoom: z - 0.1 });
  };
  const showClose = (map: maplibregl.Map) => {
    const s = nowStop();
    if (!s) return;
    map.easeTo({ center: toLngLat(s.pos), zoom: 16.7, pitch: 62, bearing: -30, padding: pad, duration: 700 });
  };

  // Kartan luonti (uudelleen, kun teema vaihtuu)
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: box,
        style: buildStyle(palette(dark), geoRef.current),
        center: [23.80, 61.497],
        zoom: 15.5,
        pitch: PITCH,
        bearing: BEARING,
        attributionControl: false,
        fadeDuration: 0,
      });
    } catch {
      failRef.current();
      return;
    }
    mapRef.current = map;
    let loaded = false;
    const timer = setTimeout(() => !loaded && failRef.current(), 12_000);
    map.on('error', (e) => {
      // Tiilipalvelu ei vastaa eikä välimuistissa ole mitään: takaisin 2D-karttaan
      if (!loaded && (e as { sourceId?: string }).sourceId === 'omt') failRef.current();
    });
    map.on('load', () => {
      loaded = true;
      clearTimeout(timer);
      map.setLight({ anchor: 'viewport', position: [1.2, 210, 30], intensity: dark ? 0.3 : 0.25, color: '#ffffff' });
      showRoute(map);
    });
    return () => {
      clearTimeout(timer);
      for (const m of markersRef.current) m.remove();
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, [dark]);

  // Reitti ja merkit päivittyvät datan muuttuessa
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const src = map.getSource('route') as maplibregl.GeoJSONSource | undefined;
    src?.setData(routeGeoJSON(geo));
    for (const m of markersRef.current) m.remove();
    markersRef.current = [
      ...geo.others.map((o) => new maplibregl.Marker({ element: markerEl(`map3d-other${o.week ? ' week' : ''}`) }).setLngLat(toLngLat(o.pos)).addTo(map)),
      ...geo.stops.map((s) => new maplibregl.Marker({ element: markerEl(`map3d-stop ${s.state}`, String(s.n)) }).setLngLat(toLngLat(s.pos)).addTo(map)),
    ];
  }, [geo, dark]);

  const toggleClose = () => {
    const map = mapRef.current;
    if (!map) return;
    if (close) showRoute(map);
    else showClose(map);
    setClose(!close);
  };

  return (
    <div className="route-map map3d">
      <div ref={boxRef} className="map3d-canvas" />
      <div className="map-zoom">
        <button type="button" aria-label="Lähennä" onClick={() => mapRef.current?.zoomIn()}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
        <button type="button" aria-label="Loitonna" onClick={() => mapRef.current?.zoomOut()}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
            <path d="M5 12h14" />
          </svg>
        </button>
        <button type="button" aria-label="Vaihda 2D-karttaan" className="map-mode" onClick={onSwitch2d}>
          2D
        </button>
      </div>
      {nowStop() && (
        <button type="button" className="map-home" onClick={toggleClose}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
          </svg>
          {close ? 'Koko reitti' : 'Lähikuva'}
        </button>
      )}
      <span className="map-attrib">© OpenMapTiles © OpenStreetMap</span>
    </div>
  );
}
