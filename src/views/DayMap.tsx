import { Component, type CSSProperties, type PointerEvent, type ReactNode, type RefObject, Suspense, lazy, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Site } from '../db/schema';
import { type LatLon, MAP_VIEW_HOME, type MapView, allWalkPaths, applyView, fitProjection, spread, walkPath, zoomAt } from '../lib/geo';
import type { Snapshot } from '../scheduler/context';
import type { DayPlan } from '../scheduler/planDay';
import { type RouteView, buildRoute } from '../scheduler/route';
import { routeGeometry } from '../lib/routeGeo';

const Map3D = lazy(() => import('./Map3D'));
const MODE_KEY = 'kartta';

/** Jos 3D-kartan lataus kaatuu, näytetään 2D-kartta. */
class Map3DBoundary extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onFail();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const hasPos = (s?: Site): s is Site & { lat: number; lon: number } => s?.lat !== undefined && s?.lon !== undefined;

/** Kuinka paljon päivän suunnitelmaa näkyy kartan alareunassa ennen vieritystä (px). */
const PEEK = 240;

/**
 * Tänään-näkymän pohja: iso kartta taustalla ja päivän suunnitelma paneelina sen päällä.
 * Paneeli vieritetään ylös kartan päälle; kahvan napautus tekee saman.
 */
export function TodayMapLayout({ snap, plan, children }: { snap: Snapshot; plan: DayPlan; children: ReactNode }) {
  const route = useMemo(() => buildRoute(snap, plan), [snap, plan]);
  const geo = useMemo(() => routeGeometry(snap.sites, route), [snap.sites, route]);
  // 3D-kartta oletuksena; valinta muistetaan. Jos 3D ei käynnisty, käytetään 2D:tä.
  const [mode, setMode] = useState<'3d' | '2d'>(() => (localStorage.getItem(MODE_KEY) === '2d' ? '2d' : '3d'));
  const [failed, setFailed] = useState(false);
  const chooseMode = (m: '3d' | '2d') => {
    localStorage.setItem(MODE_KEY, m);
    setFailed(false);
    setMode(m);
  };
  const map2d = <RouteMap snap={snap} route={route} on3d={() => chooseMode('3d')} />;
  const sheetRef = useRef<HTMLDivElement>(null);

  const openSheet = () => {
    const el = sheetRef.current;
    if (!el) return;
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY, behavior: 'smooth' });
  };

  // Kartan kulmassa: nykyinen kohde tai seuraava
  const nowIdx = route.stops.findIndex((s) => s.state === 'now');
  const nextIdx = route.stops.findIndex((s) => s.state === 'next');
  const chipIdx = nowIdx >= 0 ? nowIdx : nextIdx;
  const chip = chipIdx >= 0 ? route.stops[chipIdx] : undefined;

  return (
    <div className="today-map" style={{ '--peek': `${PEEK}px` } as CSSProperties}>
      <div className="route-map-wrap">
        {mode === '3d' && !failed ? (
          <Map3DBoundary onFail={() => setFailed(true)}>
            <Suspense fallback={map2d}>
              <Map3D geo={geo} topInset={TOP_INSET} bottomInset={PEEK} onFail={() => setFailed(true)} onSwitch2d={() => chooseMode('2d')} />
            </Suspense>
          </Map3DBoundary>
        ) : (
          map2d
        )}
        {chip && (
          <div className="route-title-chip">
            <span className={`chip-dot${nowIdx >= 0 ? ' now' : ''}`} aria-hidden="true" />
            <span className="route-title-text">
              {nowIdx >= 0 ? '' : 'Seuraavaksi: '}
              {chip.name}
            </span>
            <span className="small muted">
              {chipIdx + 1}/{route.stops.length}
            </span>
          </div>
        )}
      </div>
      <div className="today-sheet" ref={sheetRef}>
        <button type="button" className="route-handle" onClick={openSheet} aria-label="Näytä päivän suunnitelma">
          <span className="route-grip" aria-hidden="true" />
        </button>
        {children}
      </div>
    </div>
  );
}

const DOT_R = 12;
/** Kartan yläreunan varaus otsikolle ja napeille (px) */
const TOP_INSET = 64;
/** Paneelin yläpuolelle jätettävä tila "Reittiin"-napille (px) */
const BOTTOM_INSET = PEEK + 60;

const pathD = (pts: [number, number][]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');

function useSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/**
 * Kartta: taustalla kohteiden väliset kävelyreitit katuina, päällä päivän reitti numeroituna.
 * Raahaus siirtää, kahden sormen nipistys ja +/− zoomaavat, "Reittiin" palauttaa alkuun.
 */
function RouteMap({ snap, route, on3d }: { snap: Snapshot; route: RouteView; on3d?: () => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const { w, h } = useSize(boxRef);
  const [view, setView] = useState<MapView>(MAP_VIEW_HOME);
  const pointers = useRef(new Map<number, [number, number]>());

  const byId = new Map(snap.sites.map((s) => [s.id, s]));
  const placed = route.stops
    .map((s, i) => ({ stop: s, n: i + 1, site: s.siteId ? byId.get(s.siteId) : undefined }))
    .filter((x): x is typeof x & { site: Site & { lat: number; lon: number } } => hasPos(x.site));
  const all = snap.sites.filter(hasPos);

  // Perusprojektio: päivän reitti (tai kaikki kohteet) sovitetaan alueeseen otsikon ja paneelin väliin
  const visH = Math.max(h - TOP_INSET - BOTTOM_INSET, 80);
  const focus: LatLon[] = (placed.length >= 2 ? placed.map((p) => p.site) : all).map((s) => [s.lat, s.lon]);
  const base = fitProjection(focus, w || 1, visH, 36);
  const proj = (p: LatLon) => applyView(view, ((q) => [q[0], q[1] + TOP_INSET] as [number, number])(base(p)));

  const local = (e: PointerEvent): [number, number] => {
    const r = boxRef.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const onDown = (e: PointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, local(e));
  };
  const onMove = (e: PointerEvent) => {
    const ps = pointers.current;
    const prev = ps.get(e.pointerId);
    if (!prev) return;
    const before = [...ps.values()];
    const pt = local(e);
    ps.set(e.pointerId, pt);
    if (ps.size === 1) {
      setView((v) => ({ ...v, tx: v.tx + pt[0] - prev[0], ty: v.ty + pt[1] - prev[1] }));
      return;
    }
    const after = [...ps.values()];
    const [a0, b0] = before;
    const [a1, b1] = after;
    const d0 = Math.hypot(b0[0] - a0[0], b0[1] - a0[1]);
    const d1 = Math.hypot(b1[0] - a1[0], b1[1] - a1[1]);
    if (d0 < 1) return;
    const m0: [number, number] = [(a0[0] + b0[0]) / 2, (a0[1] + b0[1]) / 2];
    const m1: [number, number] = [(a1[0] + b1[0]) / 2, (a1[1] + b1[1]) / 2];
    setView((v) => {
      const z = zoomAt(v, d1 / d0, m0[0], m0[1]);
      return { ...z, tx: z.tx + m1[0] - m0[0], ty: z.ty + m1[1] - m0[1] };
    });
  };
  const onUp = (e: PointerEvent) => {
    pointers.current.delete(e.pointerId);
  };
  const zoomBtn = (f: number) => setView((v) => zoomAt(v, f, w / 2, TOP_INSET + visH / 2));

  if (all.length === 0) return <div className="route-map" ref={boxRef} />;

  const streets = w > 0 ? allWalkPaths().map((p) => pathD(p.map(proj))) : [];

  // Reitti osissa: tehty (yhtenäinen) ja tuleva (katkoviiva)
  const done: string[] = [];
  const next: string[] = [];
  for (let i = 1; i < placed.length; i++) {
    const a = placed[i - 1];
    const b = placed[i];
    const pts = walkPath(a.site.name, b.site.name) ?? [
      [a.site.lat, a.site.lon],
      [b.site.lat, b.site.lon],
    ];
    (b.stop.state === 'next' ? next : done).push(pathD(pts.map(proj)));
  }
  const onRoute = new Set(placed.map((p) => p.site.id));
  const weekLeft = new Set(route.elsewhere.map((e) => e.siteId));
  const dots = spread(placed.map((p) => proj([p.site.lat, p.site.lon])), 2 * DOT_R + 4);

  return (
    <div className="route-map" ref={boxRef}>
      {w > 0 && (
        <svg
          width={w}
          height={h}
          viewBox={`0 0 ${w} ${h}`}
          role="img"
          aria-label="Päivän reitti kartalla"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          {streets.map((d, i) => (
            <path key={`c${i}`} d={d} className="map-casing" />
          ))}
          {streets.map((d, i) => (
            <path key={`s${i}`} d={d} className="map-street" />
          ))}
          {done.map((d, i) => (
            <path key={`d${i}`} d={d} className="map-route done" />
          ))}
          {next.map((d, i) => (
            <path key={`n${i}`} d={d} className="map-route next" />
          ))}
          {all
            .filter((s) => !onRoute.has(s.id))
            .map((s) => {
              const [x, y] = proj([s.lat, s.lon]);
              const week = weekLeft.has(s.id);
              const left = x > w - 120;
              return (
                <g key={s.id}>
                  <circle cx={x} cy={y} r={week ? 7 : 5} className={`map-other${week ? ' week' : ''}`} />
                  <text x={left ? x - 11 : x + 11} y={y} dy="0.35em" textAnchor={left ? 'end' : 'start'} className="map-label">
                    {s.name.replace(/ \(.*\)$/, '')}
                  </text>
                </g>
              );
            })}
          {placed.map(({ stop, n, site }, i) => {
            const [x, y] = dots[i];
            return (
              <g key={`${site.id}-${n}`} className={`map-dot ${stop.state}`}>
                {stop.state === 'now' && <circle cx={x} cy={y} r={DOT_R + 7} className="map-halo" />}
                <circle cx={x} cy={y} r={DOT_R} />
                <text x={x} y={y} dy="0.35em" textAnchor="middle">
                  {n}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      <div className="map-zoom">
        <button type="button" aria-label="Lähennä" onClick={() => zoomBtn(1.5)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
        <button type="button" aria-label="Loitonna" onClick={() => zoomBtn(1 / 1.5)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
            <path d="M5 12h14" />
          </svg>
        </button>
        {on3d && (
          <button type="button" aria-label="Vaihda 3D-karttaan" className="map-mode" onClick={on3d}>
            3D
          </button>
        )}
      </div>
      <button type="button" className="map-home" onClick={() => setView(MAP_VIEW_HOME)}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
        </svg>
        Reittiin
      </button>
    </div>
  );
}
