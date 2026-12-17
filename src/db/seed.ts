import { EXAMPLE_SITE_NAMES, REPORT_ADDRESSES, SEED_SITES, SITE_COORDS, type SeedSite } from '../data/seed';
import { db } from './db';
import { type Frequency, type Site, type Task, type Weekday, WORKDAYS, uid } from './schema';

const DAY_NAMES: Record<string, Weekday> = { ma: 1, ti: 2, ke: 3, to: 4, pe: 5 };

export function parseDays(s?: string): Weekday[] {
  if (!s) return [];
  return s
    .split(/[,/ ]+/)
    .map((x) => DAY_NAMES[x.trim().toLowerCase()])
    .filter((x): x is Weekday => !!x);
}

export function parseFreq(s: string, start?: number, anchor?: string): Frequency {
  const t = s.toLowerCase().replace(/\s+/g, '');
  const weekly = t.match(/^(\d+)x\/vk/);
  if (weekly) return { type: 'weekly', times: Number(weekly[1]) };
  const everyWeek = t.match(/^joka(\d+)\.?vk/);
  if (everyWeek) {
    if (!anchor) throw new Error(`Joka N. viikko -työltä puuttuu anchor: ${s}`);
    return { type: 'weekly', times: 1, everyWeeks: Number(everyWeek[1]), anchorDate: anchor };
  }
  if (/^1x\/kk/.test(t)) return { type: 'monthly', everyMonths: 1 };
  const interval = t.match(/^joka(\d+)pv/);
  if (interval) return { type: 'interval', days: Number(interval[1]) };
  const every = t.match(/^joka(\d+)\.?kk/);
  if (every) return { type: 'monthly', everyMonths: Number(every[1]), anchorMonth: start ?? 1 };
  throw new Error(`Tuntematon tiheys: ${s}`);
}

function parseWindow(s: string): { start: string; end: string } {
  const [start, end] = s.split('-').map((x) => x.trim());
  return { start, end };
}

export function buildSeed(seed: SeedSite[]): { sites: Site[]; tasks: Task[] } {
  const sites: Site[] = [];
  const tasks: Task[] = [];
  seed.forEach((s, si) => {
    const site: Site = { id: uid(), name: s.name, address: s.address, notes: s.notes, order: si + 1, lunchSpot: s.lunch || undefined, reportAs: s.report ?? REPORT_ADDRESSES[s.name] };
    const coords = SITE_COORDS[s.name];
    if (coords) [site.lat, site.lon] = coords;
    sites.push(site);
    const byName = new Map<string, Task>();
    s.tasks.forEach((t, ti) => {
      const frequency = parseFreq(t.freq, t.start, t.anchor);
      const preferredDays = parseDays(t.days);
      const allowed = parseDays(t.allowed);
      const task: Task = {
        id: uid(),
        siteId: site.id,
        name: t.name,
        frequency,
        preferredDays,
        allowedDays: allowed.length ? allowed : [...WORKDAYS],
        holidayPolicy: frequency.type === 'weekly' && frequency.times >= 2 ? 'skip' : 'reschedule',
        estimateMin: t.est,
        notes: t.notes,
        timeWindow: t.window ? parseWindow(t.window) : undefined,
        substituteCovers: t.substitute === false ? false : undefined,
        soft: t.soft || undefined,
        active: true,
        order: ti,
      };
      byName.set(t.name.toLowerCase(), task);
      tasks.push(task);
    });
    s.tasks.forEach((t) => {
      const self = byName.get(t.name.toLowerCase())!;
      const target = t.linked ? byName.get(t.linked.toLowerCase()) : undefined;
      if (target) self.linkedTaskId = target.id;
      const cover = t.coveredBy ? byName.get(t.coveredBy.toLowerCase()) : undefined;
      if (cover) self.coveredBy = cover.id;
    });
  });
  return { sites, tasks };
}

export async function seedIfEmpty(): Promise<void> {
  const seeded = await db.kv.get('seeded');
  if (!seeded) {
    await replaceSitesWithSeed();
    await db.kv.put({ key: 'seeded', value: true });
    return;
  }
  await replaceExampleSites();
}

/**
 * Jos puhelimessa on vielä vain esimerkkikohteet, vaihdetaan ne oikeaan listaan ja
 * poistetaan esimerkkikohteiden kokeilukirjaukset. Omia muokkauksia ei kosketa.
 */
export async function replaceExampleSites(): Promise<boolean> {
  const sites = await db.sites.toArray();
  if (sites.length === 0 || !sites.every((s) => EXAMPLE_SITE_NAMES.includes(s.name))) return false;
  const oldSiteIds = new Set(sites.map((s) => s.id));
  await db.transaction('rw', [db.sites, db.tasks, db.logs, db.visits, db.extras], async () => {
    await replaceSitesWithSeed();
    await db.logs.filter((l) => oldSiteIds.has(l.siteId)).delete();
    await db.visits.filter((v) => oldSiteIds.has(v.siteId)).delete();
    await db.extras.filter((e) => !!e.siteId && oldSiteIds.has(e.siteId)).delete();
  });
  return true;
}

/** Korvaa kohteet ja työt siemenlistalla. Kirjaukset säilyvät, mutta niiden linkit vanhoihin töihin katkeavat. */
export async function replaceSitesWithSeed(): Promise<void> {
  const { sites, tasks } = buildSeed(SEED_SITES);
  await db.transaction('rw', db.sites, db.tasks, async () => {
    await db.sites.clear();
    await db.tasks.clear();
    await db.sites.bulkAdd(sites);
    await db.tasks.bulkAdd(tasks);
  });
}
