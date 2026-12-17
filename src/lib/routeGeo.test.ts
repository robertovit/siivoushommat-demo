import { describe, expect, it } from 'vitest';
import type { Site } from '../db/schema';
import type { RouteView } from '../scheduler/route';
import { focusPoints, routeGeometry } from './routeGeo';

const site = (id: string, name: string, lat?: number, lon?: number): Site => ({ id, name, order: 0, lat, lon });
const stop = (siteId: string, state: 'done' | 'now' | 'next') => ({ siteId, name: siteId, state, time: 0, remainingMin: 0, doneMin: 0, items: [], doneNames: [], lunch: false });

describe('reitin karttageometria', () => {
  const sites = [site('a', 'Kisällinkatu 9', 61.4975, 23.799), site('b', 'Valssikatu 2 A-C', 61.4971, 23.7999), site('c', 'Kulmakauppa (toimisto)', 61.50, 23.80), site('d', 'Ei sijaintia')];
  const route: RouteView = { stops: [stop('a', 'done'), stop('b', 'now'), stop('d', 'next')], remainingMin: 0, finishAt: 0, elsewhere: [{ siteId: 'c', name: 'Kulmakauppa', min: 30 }] };

  it('ohittaa kohteet ilman sijaintia ja pitää numeroinnin', () => {
    const g = routeGeometry(sites, route);
    expect(g.stops.map((s) => [s.n, s.siteId])).toEqual([
      [1, 'a'],
      [2, 'b'],
    ]);
    expect(g.segments).toHaveLength(1);
    expect(g.segments[0].state).toBe('done');
    expect(g.segments[0].path.length).toBeGreaterThanOrEqual(2);
  });

  it('merkitsee viikon muut kohteet ja siistii nimen', () => {
    const g = routeGeometry(sites, route);
    expect(g.others).toEqual([{ siteId: 'c', name: 'Kulmakauppa', pos: [61.50, 23.80], week: true }]);
  });

  it('rajaa ensisijaisesti jäljellä olevaan reittiin', () => {
    const g = routeGeometry(sites, { ...route, stops: [stop('c', 'done'), stop('a', 'now'), stop('b', 'next')] });
    expect(focusPoints(g)).toEqual([
      [61.4975, 23.799],
      [61.4971, 23.7999],
    ]);
  });
});
