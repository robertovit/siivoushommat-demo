import { type PauseType, type Site, isAddon } from '../db/schema';
import { MIN, addDays, atTime, parseISODate, toISODate, weekDates, weekday } from '../lib/dates';
import { buildContext, datesBetween, type EffectiveStatus, type Snapshot } from './context';
import { buildEstimator, type Estimator, median, segmentsMinutes } from './estimates';
import { isAllowedOn, taskStatus, type TaskStatus } from './obligations';
import { commuteMeters, walkMeters } from './geo';
import { type LearnedOrder, NO_LEARNED_ORDER, learnOrder } from './order';

export type Reason =
  | 'overdue' // rästi
  | 'forced' // viimeinen mahdollinen päivä
  | 'extra' // lisätyö
  | 'active' // kesken
  | 'needed' // tavalliset päivät eivät riitä
  | 'today' // tavallinen päivä
  | 'linked' // tehdään linkitetyn työn kanssa
  | 'fill'; // joustava täyte

export const REASON_LABEL: Record<Reason, string> = {
  overdue: 'Rästi',
  forced: 'Tarvitaan tänään',
  extra: 'Lisätyö',
  active: 'Kesken',
  needed: 'Tarvitaan',
  today: '',
  linked: 'Linkitetty',
  fill: 'Etuajassa',
};

const PRIORITY: Record<Reason, number> = {
  overdue: 0,
  forced: 0,
  extra: 0,
  active: 0,
  needed: 1,
  today: 2,
  linked: 3,
  fill: 4,
};

export interface PlanItem {
  key: string;
  kind: 'task' | 'extra';
  id: string; // taskId tai extraId
  siteId: string | null;
  name: string;
  /** Jäljellä oleva arvioitu kesto */
  estimateMin: number;
  spentMin: number;
  reason: Reason;
  deferrable: boolean;
  done: boolean;
  running: boolean;
  status?: TaskStatus;
  /** ⚡ Pikaversio: päivä ei mahdu, mutta työtä ei voi siirtää (viikon/kuun viimeinen päivä). Normaali kesto. */
  quickFromMin?: number;
}

export interface PlanStop {
  siteId: string | null;
  siteName: string;
  travelMin: number;
  overheadMin: number;
  items: PlanItem[];
  estStart: number;
  estEnd: number;
  isCurrent: boolean;
  /** Kohteen aikaikkuna (esim. 7–9), jos jollakin sen työllä on sellainen */
  window?: { start: number; end: number };
  /** Ennustettu aloitus on aikaikkunan jälkeen */
  late: boolean;
  /** Päivän tauko (lounas) pidetään tässä kohteessa: saavuttaessa ennen töitä tai (lunchAfter) töiden jälkeen */
  lunch?: boolean;
  /** Lounas vasta kohteen töiden jälkeen, ennen siirtymää seuraavaan */
  lunchAfter?: boolean;
}

export interface PlanBreak {
  type: Exclude<PauseType, 'away'>;
  min: number;
  at: number;
  /** Pidetään edellisen kohteen käynnin aikana */
  during?: boolean;
  /** Lounaspaikka, jossa tauko pidetään */
  siteName?: string;
}

export type TimelineEntry = { kind: 'stop'; stop: PlanStop } | { kind: 'break'; brk: PlanBreak };

export interface DayPlan {
  date: string;
  status: EffectiveStatus;
  started: boolean;
  ended: boolean;
  dayStart: number;
  dayEnd: number;
  now: number;
  timeline: TimelineEntry[];
  stops: PlanStop[];
  doneItems: PlanItem[];
  /** Ehdotukset, jos aikaa jää */
  suggestions: PlanItem[];
  /** Siirretty myöhemmäksi ylikuorman vuoksi */
  deferred: PlanItem[];
  /** Montako viimeisen mahdollisuuden työtä on lyhennetty pikaversioksi */
  quickCount: number;
  /** Montako saman viikonpäivän aiempaa päivää reitin järjestyksen oppimisessa oli mukana */
  learnedDays: number;
  workMin: number;
  availableMin: number;
  load: number;
  /** Ennustettu jousto päivän lopussa (+ = aikaa jää, - = ylitys) */
  slackMin: number;
  finishAt: number;
  awayNow: boolean;
  onBreak: PauseType | null;
  /** Viikon työaikapankki ennen tätä päivää (+ = tehty yli, päivä lyhenee) */
  bankMin: number;
  /** Päivän taukobudjetti (asetus tai toteutuneiden taukojen mediaani, kumpi suurempi) */
  pauseMin: number;
}

/**
 * Viikon työaikapankki ennen annettua päivää: päättyneiden päivien pituus (poissaolot pois)
 * miinus normaali työpäivä, saman viikon ajalta.
 */
export function weekBankMin(snap: Snapshot, date: string, span = workSpanMin(snap)): number {
  let bank = 0;
  for (const d of weekDates(date)) {
    if (d >= date) break;
    const day = snap.days.find((x) => x.date === d);
    if (!day?.start || !day.end) continue;
    const away = day.pauses.filter((p) => p.type === 'away').reduce((s, p) => s + ((p.end ?? day.end!) - p.start) / MIN, 0);
    bank += (day.end - day.start) / MIN - away - span;
  }
  return Math.round(bank);
}

export function workSpanMin(snap: Snapshot): number {
  const [sh, sm] = snap.settings.workStart.split(':').map(Number);
  const [eh, em] = snap.settings.workEnd.split(':').map(Number);
  return eh * 60 + em - (sh * 60 + sm);
}

/** Näin pitkä pidetty tauko tarkoittaa, että lounas on syöty: taukobudjetin loppua ei enää suunnitella */
export const LUNCH_DONE_MIN = 20;

/** Montako viimeisintä päättynyttä työpäivää tauon pituuden oppimisessa käytetään */
const PAUSE_LEARN_DAYS = 10;
/** Toteutunutta taukoa käytetään, kun näin monelta päivältä on kirjattu tauko */
const PAUSE_MIN_DAYS = 3;

/**
 * Päivän taukobudjetti: asetus tai toteutuneiden taukojen mediaani (10 viimeistä päivää), kumpi suurempi.
 * Tauko venyy helposti muutaman minuutin, eikä sitä tarvitse katsoa minuutilleen; suunnitelma varautuu siihen.
 */
export function pauseBudget(snap: Snapshot, date: string): { min: number; learned?: number; days: number } {
  const totals = snap.days
    .filter((d) => d.date < date && d.start && d.end && d.pauses.some((p) => p.type !== 'away' && p.end))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, PAUSE_LEARN_DAYS)
    .map((d) => pauseUsedMin(d.pauses, d.end!));
  if (totals.length < PAUSE_MIN_DAYS) return { min: snap.settings.pauseMin, days: totals.length };
  const learned = Math.round(median(totals));
  return { min: Math.max(snap.settings.pauseMin, learned), learned, days: totals.length };
}

/** Taukoa käytetty minuutteina (kaikki tauot yhteensä, käynnissä oleva mukaan lukien). */
export function pauseUsedMin(pauses: { type: PauseType; start: number; end?: number }[], now: number): number {
  return pauses.filter((p) => p.type !== 'away').reduce((s, p) => s + ((p.end ?? now) - p.start) / MIN, 0);
}

export function planDay(snap: Snapshot, date: string, now: number): DayPlan {
  const ctx = buildContext(snap);
  const est = buildEstimator(snap);
  const status = ctx.statusOf(date);
  const day = ctx.dayMap.get(date);
  const span = workSpanMin(snap);

  const started = !!day?.start;
  const ended = !!day?.end;
  const defaultStart = atTime(date, snap.settings.workStart);
  const dayStart = day?.start ?? Math.max(defaultStart, Math.min(now, atTime(date, snap.settings.workEnd)));
  const pauses = day?.pauses ?? [];
  const openPause = pauses.find((p) => p.end === undefined);
  const awayMin = pauses
    .filter((p) => p.type === 'away')
    .reduce((s, p) => s + ((p.end ?? now) - p.start) / MIN, 0);
  // Työaikapankki: viikon aiempien päivien yli-/alitunnit lyhentävät/pidentävät tätä päivää
  const bankMin = weekBankMin(snap, date, span);
  const dayEnd = dayStart + Math.max(0, span + awayMin - bankMin) * MIN;
  const cursorStart = ended ? dayEnd : Math.max(now, dayStart);

  // Tauot: kirjatut tauot kuluttavat paikkoja; yli 30 min myöhässä olevat oletetaan pidetyiksi.
  // Yksi yhteinen taukobudjetti; jäljellä oleva osa varataan päivän keskelle (tai heti, jos tauko on käynnissä)
  const pauseMin = pauseBudget(snap, date).min;
  const pauseLeft = Math.max(0, pauseMin - pauseUsedMin(pauses, now));
  const pendingBreaks: PlanBreak[] = [];
  const onPause = !!openPause && openPause.type !== 'away';
  // Kun lounas on jo syöty (pidetty vähintään LUNCH_DONE_MIN min tauko), budjetin loppua ei pakoteta päivään
  // eikä lounaspaikkaa lisätä reittiin. Käynnissä olevan tauon aikana loppu varataan kuten ennenkin.
  const lunchDone = pauses.some((p) => p.type !== 'away' && p.end !== undefined && (p.end - p.start) / MIN >= LUNCH_DONE_MIN);
  if (!ended && pauseLeft > 0 && (onPause || !lunchDone)) {
    pendingBreaks.push({ type: 'break', min: pauseLeft, at: onPause ? cursorStart : dayStart + (span / 2) * MIN });
  }

  const base: DayPlan = {
    date,
    status,
    started,
    ended,
    dayStart,
    dayEnd,
    now,
    timeline: [],
    stops: [],
    doneItems: [],
    suggestions: [],
    deferred: [],
    quickCount: 0,
    learnedDays: 0,
    workMin: 0,
    availableMin: 0,
    load: 0,
    slackMin: 0,
    finishAt: cursorStart,
    awayNow: openPause?.type === 'away',
    onBreak: openPause?.type ?? null,
    bankMin,
    pauseMin,
  };

  const siteById = new Map(snap.sites.map((s) => [s.id, s]));
  const todaysLogs = snap.logs.filter((l) => l.date === date);
  const logByTask = new Map(todaysLogs.map((l) => [l.taskId, l]));

  // Tehdyt tänään
  for (const l of todaysLogs.filter((l) => l.done)) {
    const t = snap.tasks.find((t) => t.id === l.taskId);
    base.doneItems.push({
      key: `t:${l.taskId}`,
      kind: 'task',
      id: l.taskId,
      siteId: l.siteId,
      name: t?.name ?? '?',
      estimateMin: 0,
      spentMin: segmentsMinutes(l.segments, now),
      reason: 'today',
      deferrable: false,
      done: true,
      running: false,
    });
  }
  const extrasToday = snap.extras.filter((e) => e.done && e.doneAt && sameDate(e.doneAt, date));
  for (const e of extrasToday) {
    base.doneItems.push({
      key: `e:${e.id}`,
      kind: 'extra',
      id: e.id,
      siteId: e.siteId ?? null,
      name: e.name,
      estimateMin: 0,
      spentMin: segmentsMinutes(e.segments, now),
      reason: 'extra',
      deferrable: false,
      done: true,
      running: false,
    });
  }

  if (status !== 'normal') return base;

  // --- Ehdokkaat ---
  const holidayWeek = weekDates(date).some((d) => ctx.statusOf(d) === 'holiday');
  const candidates: PlanItem[] = [];
  const fills: PlanItem[] = [];

  // Aamu-kohteet: porrashuoneiden kierros (ylhäältä alas) sisältää aulan (aula.coveredBy = kierros)
  const coversTasks = new Map<string, string[]>();
  for (const t of snap.tasks) if (t.active && t.coveredBy) coversTasks.set(t.coveredBy, [...(coversTasks.get(t.coveredBy) ?? []), t.id]);
  const aamuSites = new Set(snap.tasks.filter((t) => t.active && t.coveredBy).map((t) => t.siteId));
  /**
   * Tiistai on Aamu-kohteiden pesulapäivä: reitin kohteissa tehdään rästit ja päivän päätyö,
   * eli kerran viikossa tehtävä työ ilman omaa päivää (pesula). Kierros ja kk-työt eivät ole päätyötä.
   * Pesulan vuoksi ei lähdetä uuteen kohteeseen: päätyö koskee vain kohteita, joissa käydään muutenkin.
   */
  const mainWorkToday = (task: (typeof snap.tasks)[number]) =>
    weekday(date) === MAIN_WORK_WEEKDAY && aamuSites.has(task.siteId) && task.preferredDays.length === 0 && !coversTasks.has(task.id);
  const linkedPending: { item: PlanItem; baseTaskId: string }[] = [];

  const makeItem = (st: TaskStatus, reason: Reason, deferrable: boolean): PlanItem => {
    const log = logByTask.get(st.task.id);
    const spent = log ? segmentsMinutes(log.segments, now) : 0;
    const running = !!log?.segments.some((s) => s.end === undefined);
    const full = est.task(st.task.id, date);
    return {
      key: `t:${st.task.id}`,
      kind: 'task',
      id: st.task.id,
      siteId: st.task.siteId,
      name: st.task.name,
      estimateMin: spent > 0 ? Math.max(2, full - spent) : full,
      spentMin: spent,
      reason: spent > 0 ? 'active' : reason,
      deferrable: spent > 0 ? false : deferrable,
      done: false,
      running,
      status: st,
    };
  };

  for (const task of snap.tasks) {
    if (!task.active || !siteById.has(task.siteId)) continue;
    const st = taskStatus(task, date, ctx);
    if (st.doneToday) continue;
    const inProgress = (logByTask.get(task.id)?.segments.length ?? 0) > 0;
    const allowed = isAllowedOn(task, date) || st.anyDay === true;
    const preferredToday = (task.preferredDays as number[]).includes(weekday(date));
    if (st.remaining <= 0 && !inProgress) continue;
    if (!allowed && !inProgress) continue;

    if (inProgress) {
      candidates.push(makeItem(st, 'active', false));
    } else if (task.frequency.type === 'weekly') {
      const times = task.frequency.times;
      if (st.overdue > 0) candidates.push(makeItem(st, 'overdue', false));
      else if (st.remaining >= st.remainingWorkDays)
        // Arkipyhäviikolla siirrettävät työt tehdään "jos ehtii": eivät pakota päivää yli
        candidates.push(makeItem(st, 'forced', holidayWeek && task.holidayPolicy === 'reschedule' && !task.timeWindow));
      else if (preferredToday) {
        // Monta kertaa viikossa tehtävä työ (esim. aula): jos edellinen kerta tehtiin vasta eilen
        // (maanantain rästi tiistaina) ja viikkoon mahtuu vielä, tämän päivän kerran voi siirtää ylikuormassa.
        const yesterday = addDays(date, -1);
        const doneYesterday = (ctx.doneByTask.get(task.id) ?? []).some((l) => l.date === yesterday);
        // Auloja ei tehdä peräkkäisinä päivinä: eilen tehty (tai eilen porrashuoneiden kierroksessa mukana ollut)
        // aula jätetään tänään pois, jos sen ehtii myöhempänä tavallisena päivänä (Aamu: ti rästi → ei ke, vaan pe).
        const coveredYesterday = !!task.coveredBy && (ctx.doneByTask.get(task.coveredBy) ?? []).some((l) => l.date === yesterday);
        if (times >= 2 && (doneYesterday || coveredYesterday) && st.remaining < st.remainingPreferredDays) continue;
        // Tavallisia päiviä enemmän kuin kertoja (esim. aula 2x ma/ke/pe): tämän päivän kerran voi siirtää
        const flexible = times === 1 || (doneYesterday && st.remaining < st.remainingWorkDays) || st.remaining < st.remainingPreferredDays;
        candidates.push(makeItem(st, 'today', flexible && !task.timeWindow));
      }
      else if (task.preferredDays.length > 0 && st.remaining > st.remainingPreferredDays)
        candidates.push(makeItem(st, 'needed', !task.timeWindow));
      else if (times === 1 && !task.timeWindow) fills.push(makeItem(st, 'fill', true));
    } else {
      if (st.remainingWorkDays <= 2 && !task.soft) candidates.push(makeItem(st, 'forced', false));
      else if (task.linkedTaskId) {
        const item = makeItem(st, 'linked', true);
        linkedPending.push({ item, baseTaskId: task.linkedTaskId });
        if (st.remainingWorkDays <= 5 && !task.soft) fills.push({ ...item, reason: 'fill' });
      } else if (preferredToday) candidates.push(makeItem(st, 'today', true));
      else fills.push(makeItem(st, 'fill', true));
    }
  }

  for (const e of snap.extras) {
    if (e.done || e.date > date) continue;
    const spent = segmentsMinutes(e.segments, now);
    candidates.push({
      key: `e:${e.id}`,
      kind: 'extra',
      id: e.id,
      siteId: e.siteId ?? null,
      name: e.name,
      estimateMin: spent > 0 ? Math.max(2, e.estimateMin - spent) : e.estimateMin,
      spentMin: spent,
      reason: spent > 0 ? 'active' : 'extra',
      deferrable: false,
      done: false,
      running: e.segments.some((s) => s.end === undefined),
    });
  }

  // --- Reititys ja kuormitus ---
  const currentVisit = snap.visits.find((v) => v.date === date && v.end === undefined);

  // Tiistain päätyö (Aamu-pesula) niissä kohteissa, joissa reitti käy muutenkin (rästi, muu työ tai käynti nyt)
  const routeSites = new Set(candidates.map((i) => i.siteId));
  if (currentVisit) routeSites.add(currentVisit.siteId);
  for (let k = fills.length - 1; k >= 0; k--) {
    const f = fills[k];
    if (f.kind !== 'task' || f.status?.task.frequency.type !== 'weekly' || !routeSites.has(f.siteId) || !mainWorkToday(f.status.task)) continue;
    fills.splice(k, 1);
    candidates.push({ ...f, reason: 'today' });
  }
  const lastVisit = snap.visits
    .filter((v) => v.date === date)
    .sort((a, b) => b.start - a.start)[0];
  const startSite = currentVisit?.siteId ?? lastVisit?.siteId ?? null;
  const pendingBreakMin = pendingBreaks.reduce((s, b) => s + b.min, 0);
  const availableMin = Math.max(0, (dayEnd - cursorStart) / MIN - pendingBreakMin);

  // Opittu työjärjestys saman viikonpäivän aiemmista käynneistä (alkaneena päivänä vain samasta kohteesta alkaneet)
  const dayFirstSite = snap.visits.filter((v) => v.date === date).sort((a, b) => a.start - b.start)[0]?.siteId ?? null;
  const learned = learnOrder(snap, date, dayFirstSite);
  // Sama kohdejoukko järjestetään vain kerran (suunnittelu kokeilee monta työyhdistelmää)
  const routeCache = new Map<string, number[]>();
  const evaluate = (items: PlanItem[]) => {
    const stops = route(items, siteById, est, startSite, currentVisit?.siteId ?? null, date, learned, dayFirstSite, routeCache);
    const work = stops.reduce((s, st) => s + st.travelMin + st.overheadMin + st.items.reduce((a, i) => a + i.estimateMin, 0), 0);
    return { stops, work };
  };
  /** Reitin hinta minuutteina: työ + kävelymatkan paino (siirtymäarvio on usein sama 5 min joka kohteeseen) */
  const routeCost = (items: PlanItem[]) => {
    const { stops, work } = evaluate(items);
    let meters = 0;
    let prev = startSite;
    for (const st of stops) {
      if (st.siteId === null) continue;
      if (prev !== null) meters += walkMeters(siteById.get(prev), siteById.get(st.siteId)) ?? 0;
      prev = st.siteId;
    }
    return work + (meters / 100) * DISTANCE_WEIGHT_PER_100M;
  };

  const { targetLoadMin, targetLoadMax } = snap.settings;
  const atCurrentSite = (i: PlanItem) => !!currentVisit && i.siteId === currentVisit.siteId;
  const isMonthly = (i: PlanItem) => i.status?.task.frequency.type !== 'weekly';
  const isSoft = (i: PlanItem) => !!i.status?.task.soft;
  let selected = [...candidates];
  /** Lisää linkitetyt kk-työt pohjatöidensä seuraksi; limit = vain jos mahtuu tavoitekuormaan */
  const addLinked = (limit: boolean) => {
    const present = new Set([...selected.map((i) => i.id), ...base.doneItems.map((i) => i.id)]);
    const selectedNow = new Set(selected.map((i) => i.id));
    for (const { item, baseTaskId } of linkedPending) {
      if (!present.has(baseTaskId) || present.has(item.id)) continue;
      // Plus tehdään pohjatyön kierroksella: ei omaa käyntiä, kun pohjatyö on jo tehty ja kohteesta lähdetty
      if (item.status && isAddon(item.status.task) && !selectedNow.has(baseTaskId) && currentVisit?.siteId !== item.siteId) continue;
      if (limit && availableMin > 0 && evaluate([...selected, item]).work / availableMin > targetLoadMax) continue;
      selected.push(item);
      present.add(item.id);
    }
  };
  addLinked(false);

  // Työ, joka sisältyy toiseen saman päivän työhön (aula porrashuoneiden kierroksessa), jätetään pois,
  // jos sen ehtii vielä tehdä toisena tavallisena päivänä
  const doneTodayIds = new Set(base.doneItems.map((i) => i.id));
  const isCovered = (i: PlanItem, ids: Set<string>) => {
    const by = i.status?.task.coveredBy;
    if (!by || !i.status || i.reason === 'active' || i.reason === 'overdue') return false;
    return (ids.has(by) || doneTodayIds.has(by)) && i.status.remaining < i.status.remainingPreferredDays;
  };
  const dropCovered = () => {
    const ids = new Set(selected.map((i) => i.id));
    selected = selected.filter((i) => !isCovered(i, ids));
  };
  dropCovered();

  // Aamu-kohteet: porrashuoneiden kierros (ylhäältä alas) sisältää aulan. Samana päivänä kuin aula
  // (myös rästiaula) kierrosta ei oteta täytteeksi, ettei aula tule siivotuksi kahdesti samana päivänä.
  const isRound = (i: PlanItem) => i.kind === 'task' && coversTasks.has(i.id);
  const roundOnCoveredDay = (i: PlanItem) =>
    isRound(i) && coversTasks.get(i.id)!.some((id) => doneTodayIds.has(id) || selected.some((x) => x.id === id));

  let { work } = evaluate(selected);

  // Ylikuorma: siirrä joustavia töitä myöhemmäksi
  const deferred: PlanItem[] = [];
  // Kun työaikaa ei ole jäljellä, kaikki siirrettävä siirtyy
  while (availableMin <= 0 ? selected.some((i) => i.deferrable) : work / availableMin > targetLoadMax) {
    // Ensin joustavat (plus), sitten kk-työt (niillä on koko kuukausi aikaa), sitten joustavimmat viikkotyöt.
    // Kohteessa, jossa ollaan nyt, viikkotyö siirtyy viimeisenä: paikalla ollessa se kannattaa tehdä heti.
    // Muuten samanveroisista siirtyy se, jonka pois jättäminen säästää eniten (oma käynti sivussa reitiltä
    // ennen reitin varrella olevaa).
    const candidatesToDrop = selected.filter((i) => i.deferrable);
    const cost = routeCost(selected);
    const saving = new Map(candidatesToDrop.map((i) => [i, Math.round(cost - routeCost(selected.filter((x) => x !== i)))]));
    const deferrable = candidatesToDrop
      .sort(
        (a, b) =>
          Number(isSoft(b)) - Number(isSoft(a)) ||
          Number(isMonthly(b)) - Number(isMonthly(a)) ||
          Number(atCurrentSite(a)) - Number(atCurrentSite(b)) ||
          (b.status?.remainingWorkDays ?? 0) - (a.status?.remainingWorkDays ?? 0) ||
          PRIORITY[b.reason] - PRIORITY[a.reason] ||
          saving.get(b)! - saving.get(a)! ||
          b.estimateMin - a.estimateMin,
      );
    if (!deferrable.length) break;
    const drop = deferrable[0];
    selected = selected.filter((i) => i !== drop);
    deferred.push(drop);
    work = evaluate(selected).work;
  }

  // Viikon tasaus: paljonko pakollista jää tuleville päiville?
  const futureDays = weekDates(date).filter((d) => d > date && ctx.isWorkingDay(d));
  const dailyCapacity = span - pauseMin;
  const selectedIds = new Set(selected.map((i) => i.id));
  let futureNeed = 0;
  for (const task of snap.tasks) {
    if (!task.active || task.frequency.type !== 'weekly') continue;
    const st = taskStatus(task, date, ctx);
    const left = st.remaining - (selectedIds.has(task.id) ? 1 : 0);
    if (left > 0) futureNeed += left * est.task(task.id);
  }
  const futureCap = futureDays.length * dailyCapacity * targetLoadMax * 0.8; // 20 % siirtymille

  // Kk-töiden tasainen osuus: jäljellä oleva kk-työ jaettuna kuun jäljellä oleville työpäiville
  const monthEnd = toISODate(new Date(parseISODate(date).getFullYear(), parseISODate(date).getMonth() + 1, 0));
  const monthDaysLeft = datesBetween(date, monthEnd).filter((d) => ctx.isWorkingDay(d)).length || 1;
  let monthlyLeftMin = 0;
  for (const task of snap.tasks) {
    if (!task.active || task.frequency.type !== 'monthly' || task.soft) continue;
    const st = taskStatus(task, date, ctx);
    if (st.remaining > 0) monthlyLeftMin += est.task(task.id);
  }
  const monthlyQuota = monthlyLeftMin / monthDaysLeft;
  const monthlyPlanned = () => selected.filter((i) => isMonthly(i) && !i.status?.task.soft).reduce((s, i) => s + i.estimateMin, 0);

  // Täyttö: tiukalla viikolla viikkotyöt ensin; muuten samoissa kohteissa olevat, sitten kiireellisimmät
  const plannedSites = new Set(selected.map((i) => i.siteId));
  const weekTight = futureNeed > futureCap;
  // Tiistai on pesula- ja kuukausityöpäivä: Aamu-kohteiden porraskierrokset täytteenä viimeisinä
  const roundsLast = weekday(date) === ROUNDS_LAST_WEEKDAY;
  const fillOrder = fills
    .filter((f) => !selectedIds.has(f.id))
    .sort(
      (a, b) =>
        (weekTight ? Number(isMonthly(a)) - Number(isMonthly(b)) : 0) ||
        (roundsLast ? Number(isRound(a)) - Number(isRound(b)) : 0) ||
        Number(plannedSites.has(b.siteId)) - Number(plannedSites.has(a.siteId)) ||
        (a.status?.remainingWorkDays ?? 99) - (b.status?.remainingWorkDays ?? 99) ||
        a.estimateMin - b.estimateMin,
    );
  const suggestions: PlanItem[] = [];
  // Etuajassa-täyte ei vie tilaa työltä, joka siirrettiin kuorman vuoksi (esim. maanantain aula):
  // silloin täytettä ei oteta suunnitelmaan, vaan siirretty työ voi palata alempana, jos aikaa jää.
  const pushedOut = deferred.some((i) => !isSoft(i));
  for (const f of fillOrder) {
    if (selected.some((i) => i.id === f.id)) continue;
    if (roundOnCoveredDay(f)) continue;
    if (pushedOut) {
      suggestions.push(f);
      continue;
    }
    if (isCovered(f, new Set(selected.map((i) => i.id)))) continue;
    // "Jos aikaa jää" vain, jos aikaa oikeasti jää
    if (availableMin < MIN_SUGGEST_MIN) continue;
    const underTarget = availableMin > 0 && work / availableMin < targetLoadMin;
    const behindWeek = futureNeed > futureCap;
    // Tiukalla viikolla kk-töitä ei oteta täytteeksi, ellei päivä muuten jäisi vajaaksi
    const allowed = isMonthly(f)
      ? (underTarget && !behindWeek) || monthlyPlanned() < monthlyQuota
      : underTarget || behindWeek;
    const trial = evaluate([...selected, f]).work;
    if (allowed && availableMin > 0 && trial / availableMin <= targetLoadMax) {
      selected.push(f);
      dropCovered();
      work = evaluate(selected).work;
      if (!isMonthly(f)) futureNeed -= f.estimateMin;
      // Linkitetyt kk-työt mukaan vain, jos viikko ei ole tiukka ja ne mahtuvat
      if (!(futureNeed > futureCap)) addLinked(true);
      work = evaluate(selected).work;
    } else {
      suggestions.push(f);
    }
  }

  /**
   * Viimeinen mahdollisuus: viikkotyö, jonka viimeinen sallittu päivä tällä viikolla on tänään
   * (esim. sauna perjantaina), tai kk-työ kuun viimeisenä päivänä. Ei siirry eikä putoa pois.
   * Samoin lukittujen päivien viikkotyö, jonka jokainen jäljellä oleva sallittu päivä tarvitaan
   * (esim. Sorvarinkatu 66 ti ja to): tänään väliin jäänyttä kertaa ei voi tehdä myöhemmin.
   */
  const isLastChance = (i: PlanItem) => {
    const st = i.status;
    if (!st || i.kind !== 'task' || st.task.soft || isAddon(st.task)) return false;
    if (holidayWeek && st.task.holidayPolicy === 'reschedule' && st.task.frequency.type === 'weekly') return false;
    if (st.remaining <= 0) return false;
    if (st.task.frequency.type === 'weekly' && st.remaining >= st.remainingWorkDays) return true;
    return st.remainingWorkDays <= 1;
  };

  // --- Aikajana (lounas, tauot, ei ylitöitä) ---
  const lunchSites = snap.sites.filter((x) => x.lunchSpot);
  const onPauseNow = !!openPause && openPause.type !== 'away';
  const buildTimeline = (items: PlanItem[]) => {
    let { stops: routed } = evaluate(items);
    const stops: PlanStop[] = [];
    const cut: PlanItem[] = [];

    // Lounas: päivän tauko pidetään lounaspaikassa (mikro) saavuttaessa tai sen töiden jälkeen, mahdollisimman lähellä tauon tavallista ajankohtaa
    let lunchBreak: PlanBreak | undefined;
    if (lunchSites.length && pendingBreaks.length === 1 && !onPauseNow && routed.some((st) => st.siteId !== null)) {
      const target = Math.max(pendingBreaks[0].at, cursorStart);
      routed = placeLunch(routed, lunchSites, target, startSite, cursorStart, est, siteById);
      if (routed.some((st) => st.lunch)) lunchBreak = pendingBreaks[0];
    }

    let cursor = cursorStart;
    const timeline: TimelineEntry[] = [];
    const breaksLeft = [...pendingBreaks].filter((b) => b !== lunchBreak).sort((a, b) => a.at - b.at);
    const flushBreaks = (until: number) => {
      while (breaksLeft.length && breaksLeft[0].at <= until) {
        const b = breaksLeft.shift()!;
        const at = cursor; // ei tyhjää odotusta tauon ajankohtaan
        timeline.push({ kind: 'break', brk: { ...b, at } });
        cursor = at + b.min * MIN;
      }
    };
    for (const stop of routed) {
      // Jo erääntyneet tauot ennen seuraavaa kohdetta
      flushBreaks(cursor);
      stop.estStart = cursor + stop.travelMin * MIN;
      if (stop.window) {
        // Ei aloiteta ennen ikkunaa; varoitus, jos aloitus menee ikkunan yli
        stop.estStart = Math.max(stop.estStart, stop.window.start);
        stop.late = stop.estStart > stop.window.end;
      }
      // Käynnin loppu annetuilla töillä; tauot, joiden ajankohta osuu käynnin aikaan, pidetään kesken käynnin
      const lunchMin = stop.lunch && lunchBreak ? lunchBreak.min : 0;
      const endWith = (its: PlanItem[]) => {
        let e = stop.estStart + (stop.overheadMin + its.reduce((a, i) => a + i.estimateMin, 0) + lunchMin) * MIN;
        let n = 0;
        while (n < breaksLeft.length && breaksLeft[n].at < e) e += breaksLeft[n++].min * MIN;
        return { e, n };
      };
      // Ei ylitöitä: työtä ei suunnitella, jos se päättyisi työajan jälkeen.
      // Aloitetun työn (ja itse lisätyn lisätyön) saa aina tehdä loppuun.
      const isCurrent = !!currentVisit && stop.siteId === currentVisit.siteId;
      const keep: PlanItem[] = [];
      // Lisätäpät pohjatöidensä jälkeen, jotta tiedetään, mahtuiko pohjatyö
      const isAddonItem = (i: PlanItem) => !!i.status && isAddon(i.status.task);
      const ordered = [...stop.items.filter((i) => !isAddonItem(i)), ...stop.items.filter(isAddonItem)];
      for (const i of ordered) {
        const baseId = i.status && isAddon(i.status.task) ? i.status.task.linkedTaskId : undefined;
        const baseDropped = baseId !== undefined && stop.items.some((x) => x.id === baseId) && !keep.some((x) => x.id === baseId);
        const startedWork = i.reason === 'active' || i.kind === 'extra';
        if (startedWork || isLastChance(i) || (!baseDropped && endWith([...keep, i]).e <= dayEnd)) keep.push(i);
        else cut.push(i);
      }
      if (!keep.length && !isCurrent && !lunchMin) continue;
      stop.items = keep;
      const { e: end, n: nDuring } = endWith(keep);
      const during: PlanBreak[] = breaksLeft.splice(0, nDuring).map((b) => ({ ...b, at: Math.max(b.at, stop.estStart), during: true }));
      // Lounas lounaspaikkaan saavuttaessa ennen sen töitä, tai töiden jälkeen ennen lähtöä
      const lunchEntry = (at: number): TimelineEntry => ({ kind: 'break', brk: { ...lunchBreak!, at, during: true, siteName: stop.siteName } });
      if (lunchMin && !stop.lunchAfter) timeline.push(lunchEntry(stop.estStart));
      stop.estEnd = end;
      stops.push(stop);
      cursor = end;
      timeline.push({ kind: 'stop', stop });
      if (lunchMin && stop.lunchAfter) timeline.push(lunchEntry(end - lunchMin * MIN));
      for (const b of during) timeline.push({ kind: 'break', brk: b });
    }
    // Työn jälkeen jäävät tauot: näytetään omalla paikallaan, mutta valmistumisaikaan lasketaan vain niiden kesto.
    // Pelkkää taukoa ei pakoteta työajan yli: loppupäivän tauko lyhenee työajan loppuun tai jää pois.
    const workEnd = cursor;
    let trailingBreakMin = 0;
    for (const b of breaksLeft) {
      const at = Math.max(workEnd, b.at);
      const room = (dayEnd - Math.max(at, workEnd + trailingBreakMin * MIN)) / MIN;
      const min = Math.min(b.min, Math.floor(room));
      if (min < 1) continue;
      timeline.push({ kind: 'break', brk: { ...b, min, at } });
      trailingBreakMin += min;
    }
    return { stops, timeline, cut, workEnd, finishAt: workEnd + trailingBreakMin * MIN };
  };

  let built = buildTimeline(selected);

  // Täyttö: kuorman vuoksi siirretty työ palaa suunnitelmaan, jos se mahtuu työaikaan
  // (esim. kun isompi pakollinen käynti ei mahtunut ja aikaa jäi). Ensin nykyisen käynnin kohde,
  // sitten suunnitelmassa jo olevat kohteet, sitten kiireellisimmät.
  if (availableMin > 0 && deferred.length) {
    const sitesInPlan = new Set(built.stops.map((st) => st.siteId));
    const rank = (i: PlanItem) => (currentVisit && i.siteId === currentVisit.siteId ? 0 : sitesInPlan.has(i.siteId) ? 1 : 2);
    // Plus palaa vain pohjatyönsä seuraksi (pohjatyö suunnitelmassa tai käynti juuri siinä kohteessa)
    const addonOk = (i: PlanItem) => {
      const baseId = i.status && isAddon(i.status.task) ? i.status.task.linkedTaskId : undefined;
      return !baseId || selected.some((x) => x.id === baseId) || (!!currentVisit && currentVisit.siteId === i.siteId);
    };
    const backfill = [...deferred].filter((i) => addonOk(i) && !isCovered(i, new Set(selected.map((x) => x.id)))).sort(
      (a, b) =>
        rank(a) - rank(b) ||
        Number(isSoft(a)) - Number(isSoft(b)) ||
        Number(isMonthly(a)) - Number(isMonthly(b)) ||
        (a.status?.remainingWorkDays ?? 99) - (b.status?.remainingWorkDays ?? 99) ||
        a.estimateMin - b.estimateMin,
    );
    for (const item of backfill) {
      if (built.finishAt >= dayEnd) break;
      const trial = buildTimeline([...selected, item]);
      const cutIds = new Set(built.cut.map((i) => i.key));
      const noNewCuts = trial.cut.every((i) => cutIds.has(i.key));
      if (noNewCuts && trial.finishAt <= dayEnd) {
        selected = [...selected, item];
        deferred.splice(deferred.indexOf(item), 1);
        built = trial;
      }
    }
    work = evaluate(selected).work;
  }

  // Viimeisen mahdollisuuden työt eivät mahdu: ensin pois kaikki, mikä voi siirtyä, sitten ⚡ pikaversiot
  let quickCount = 0;
  if (built.finishAt > dayEnd && selected.some(isLastChance)) {
    const movable = selected
      .filter((i) => !isLastChance(i) && i.reason !== 'active' && i.kind === 'task')
      .sort(
        (a, b) =>
          Number(isSoft(b)) - Number(isSoft(a)) ||
          Number(isMonthly(b)) - Number(isMonthly(a)) ||
          (b.status?.remainingWorkDays ?? 0) - (a.status?.remainingWorkDays ?? 0) ||
          // Tavallinen työ (esim. pesula) ennen rästiä
          PRIORITY[b.reason] - PRIORITY[a.reason] ||
          b.estimateMin - a.estimateMin,
      );
    for (const drop of movable) {
      if (built.finishAt <= dayEnd) break;
      if (!selected.includes(drop)) continue;
      // Lisätäpät lähtevät pohjatyönsä mukana
      const gone = selected.filter((i) => i === drop || (i.status && isAddon(i.status.task) && i.status.task.linkedTaskId === drop.id));
      selected = selected.filter((i) => !gone.includes(i));
      deferred.push(...gone);
      built = buildTimeline(selected);
    }
    if (built.finishAt > dayEnd) {
      const quick = selected.filter((i) => isLastChance(i) && i.reason !== 'active');
      const sum = quick.reduce((a, i) => a + i.estimateMin, 0);
      const over = (built.finishAt - dayEnd) / MIN;
      const factor = sum > 0 ? Math.max(0, sum - over) / sum : 1;
      selected = selected.map((i) => {
        if (!quick.includes(i)) return i;
        const min = Math.min(i.estimateMin, Math.max(QUICK_MIN, Math.round(i.estimateMin * factor)));
        if (min >= i.estimateMin) return i;
        quickCount++;
        return { ...i, estimateMin: min, quickFromMin: i.estimateMin };
      });
      built = buildTimeline(selected);
    }
  }
  deferred.push(...built.cut);
  const { stops, timeline } = built;
  const cursor = built.finishAt;

  return {
    ...base,
    timeline,
    stops,
    // Päivä yli täynnä: "Jos aikaa jää" ei ole ajankohtainen
    suggestions: deferred.length || quickCount ? [] : suggestions.slice(0, 6),
    deferred,
    quickCount,
    learnedDays: learned.days,
    workMin: work,
    availableMin,
    load: availableMin > 0 ? work / availableMin : work > 0 ? Infinity : 0,
    slackMin: (dayEnd - cursor) / MIN,
    finishAt: cursor,
  };
}

/** Viikonpäivä (ti), jona täytteeksi otetaan ensin pesulat ja kk-työt, porraskierrokset viimeisinä */
const ROUNDS_LAST_WEEKDAY = 2;
/** Viikonpäivä (ti), jona Aamu-kohteiden pesulat ovat päivän päätyö (ei "Etuajassa") */
const MAIN_WORK_WEEKDAY = 2;

/**
 * Opitun järjestyksen paino reitissä (m) yhteensä, kaikki kohdeparit yhdessä: täysin vastoin opittua
 * kulkeva reitti maksaa tämän verran. Pieni, jotta opittu tapa ratkaisee vain lähes yhtä pitkien
 * reittien välillä eikä pakota poukkoilemaan (enintään näin paljon lisäkävelyä tavan vuoksi).
 */
const LEARNED_ORDER_TOTAL_M = 100;
/** Kohdelistan tavallinen kiertojärjestys ratkaisee vain tasatilanteet (m listapykälää kohden) */
const HABIT_M = 0.1;
/** Näin monta pysähdystä järjestetään tarkasti (2^n tilaa); enemmän ei käytännössä ole */
const MAX_EXACT_UNITS = 13;

/**
 * Kävelymatkan paino reitissä (min / 100 m): lähin kohde ensin, kun siirtymäarviot ovat samat
 * (esim. oletussiirtymä 5 min joka kohteeseen). Lastupolulta Valssikatu 7 (70 m) ennen Valssikatu 2:ta (310 m).
 */
const DISTANCE_WEIGHT_PER_100M = 2;
/**
 * Lounaan vuoksi tehdyn kiertotien hinta (min / 100 m lisäkävelyä): 300 m sivuun reitiltä vain,
 * jos lounas osuisi muuten puoli tuntia kauemmas tavallisesta ajasta.
 */
const LUNCH_DETOUR_PER_100M = 10;
/** Jos kohteen sijaintia ei tiedetä, matkaksi oletetaan tavallinen naapurikortteli */
const UNKNOWN_DISTANCE_M = 400;

/** ⚡ Pikaversion vähimmäiskesto */
export const QUICK_MIN = 5;

/** "Jos aikaa jää" -ehdotuksia ei näytetä, jos aikaa on tätä vähemmän. */
const MIN_SUGGEST_MIN = 10;

function sameDate(ms: number, date: string): boolean {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` === date;
}

/**
 * Valitse lounaspaikka: olemassa oleva lounaspaikan käynti oikealle kohdalle päivää
 * tai pelkkä lounaskäynti lähimpään lounaspaikkaan. Lounas pidetään lounaspaikkaan saavuttaessa
 * tai, jos se osuu lähemmäs tavallista ajankohtaa, kohteen töiden jälkeen ennen lähtöä.
 * Kustannus = saapumisen etäisyys tavoiteajasta + kaksinkertainen lisäsiirtymä + lisäkävely (LUNCH_DETOUR_PER_100M)
 * (+ pieni lisä pelkälle lounaskäynnille).
 */
function placeLunch(
  routed: PlanStop[],
  lunchSites: Site[],
  target: number,
  startSite: string | null,
  cursorStart: number,
  est: Estimator,
  siteById: Map<string, Site>,
): PlanStop[] {
  const addressOf = (siteId: string) => siteById.get(siteId)?.reportAs ?? siteId;
  const lunchIds = new Set(lunchSites.map((x) => x.id));
  // Käynnissä oleva ja aikaikkunalliset käynnit pysyvät alussa paikallaan
  let minPos = 0;
  // Rästikohteet (päivän alkuun) myös
  const isOverdueStop = (st: PlanStop) => st.items.some((i) => i.reason === 'overdue');
  while (minPos < routed.length && (routed[minPos].isCurrent || routed[minPos].window || isOverdueStop(routed[minPos]))) minPos++;
  const nullIdx = routed.findIndex((x) => x.siteId === null);
  const maxPos = nullIdx >= 0 ? nullIdx : routed.length;

  const withTravel = (order: PlanStop[]) =>
    order.map((st, i) => {
      const prev = i === 0 ? startSite : order[i - 1].siteId ?? startSite;
      return { ...st, travelMin: st.isCurrent || st.siteId === null ? 0 : est.travel(prev, st.siteId) };
    });
  const travelSum = (order: PlanStop[]) => order.reduce((a, x) => a + x.travelMin, 0);
  /** Reitin kävelymatka (m): lounaan vuoksi ei poukkoilla, vaan lounas joustaa ajassa */
  const meters = (order: PlanStop[]) => {
    let m = 0;
    let prev = startSite;
    for (const st of order) {
      if (st.siteId === null) continue;
      if (prev !== null) m += walkMeters(siteById.get(prev), siteById.get(st.siteId)) ?? UNKNOWN_DISTANCE_M;
      prev = st.siteId;
    }
    return m;
  };
  /** Tauon alku annetussa järjestyksessä: lounaspaikkaan saavuttaessa tai (after) sen töiden jälkeen */
  const lunchAt = (order: PlanStop[], idx: number, after: boolean) => {
    let cursor = cursorStart;
    for (let i = 0; i <= idx; i++) {
      const st = order[i];
      let start = cursor + st.travelMin * MIN;
      if (st.window) start = Math.max(start, st.window.start);
      if (i === idx && !after) return start;
      cursor = start + (st.overheadMin + st.items.reduce((a, x) => a + x.estimateMin, 0)) * MIN;
    }
    return cursor;
  };
  const baseTravel = travelSum(withTravel(routed));
  const baseMeters = meters(routed);
  let best: { order: PlanStop[]; cost: number } | undefined;
  const consider = (order: PlanStop[], idx: number, extra: number) => {
    const t = withTravel(order);
    // Töiden jälkeen vain, jos kohteessa on töitä (pelkällä lounaskäynnillä sama asia)
    for (const after of order[idx].items.length ? [false, true] : [false]) {
      const detour = Math.max(0, meters(order) - baseMeters);
      const cost = Math.abs(lunchAt(t, idx, after) - target) / MIN + 2 * (travelSum(t) - baseTravel) + (detour / 100) * LUNCH_DETOUR_PER_100M + extra;
      if (!best || cost < best.cost) best = { order: t.map((x, i) => (i === idx ? { ...x, lunch: true, lunchAfter: after || undefined } : x)), cost };
    }
  };

  const sameAddress = (a: PlanStop | undefined, b: PlanStop | undefined) =>
    !!a?.siteId && !!b?.siteId && addressOf(a.siteId) === addressOf(b.siteId);
  /** Saman osoitteen talojen väliin ei lisätä mitään */
  const canInsertAt = (order: PlanStop[], p: number) => !sameAddress(order[p - 1], order[p]);
  const lastPos = (order: PlanStop[]) => (order.length && order[order.length - 1].siteId === null ? order.length - 1 : order.length);

  // 1) Olemassa oleva lounaspaikan käynti: paikallaan tai siirrettynä yhdessä saman osoitteen talojen kanssa,
  //    jolloin lounaspaikka on lohkon viimeinen
  routed.forEach((st, i) => {
    if (!st.siteId || !lunchIds.has(st.siteId)) return;
    const mates = routed.map((x, j) => ({ x, j })).filter(({ x, j }) => j !== i && sameAddress(x, st));
    if (i < minPos || mates.some(({ j }) => j < minPos)) {
      consider(routed, i, 0);
      return;
    }
    const block = [...mates.map(({ x }) => x), st];
    const rest = routed.filter((_, j) => j !== i && !mates.some((m) => m.j === j));
    for (let p = minPos; p <= lastPos(rest); p++) {
      if (!canInsertAt(rest, p)) continue;
      consider([...rest.slice(0, p), ...block, ...rest.slice(p)], p + block.length - 1, 0);
    }
  });
  // 2) Pelkkä lounaskäynti: saman osoitteen talon perään, jos sellainen on suunnitelmassa
  for (const site of lunchSites) {
    if (routed.some((x) => x.siteId === site.id)) continue;
    const stop: PlanStop = { siteId: site.id, siteName: site.name, travelMin: 0, overheadMin: 0, items: [], estStart: 0, estEnd: 0, isCurrent: false, late: false };
    let lastMate = -1;
    routed.forEach((x, j) => {
      if (sameAddress(x, stop)) lastMate = j;
    });
    const positions =
      lastMate >= 0 ? [Math.max(lastMate + 1, minPos)] : Array.from({ length: maxPos - minPos + 1 }, (_, k) => minPos + k).filter((p) => canInsertAt(routed, p));
    for (const p of positions) consider([...routed.slice(0, p), stop, ...routed.slice(p)], p, 10);
  }
  return best ? best.order : routed;
}

function itemWindow(i: PlanItem, date: string): { start: number; end: number } | undefined {
  const w = i.status?.task.timeWindow;
  return w ? { start: atTime(date, w.start), end: atTime(date, w.end) } : undefined;
}

/**
 * Ryhmittele kohteittain ja järjestä: käynnissä oleva ja aikaikkunalliset ensin, sitten rästikohteet ja loput
 * lyhimmällä kävelyreitillä (shortestRoute).
 */
function route(
  items: PlanItem[],
  siteById: Map<string, Site>,
  est: Estimator,
  startSite: string | null,
  currentSite: string | null,
  date: string,
  learned: LearnedOrder = NO_LEARNED_ORDER,
  dayFirstSite: string | null = null,
  cache?: Map<string, number[]>,
): PlanStop[] {
  const groups = new Map<string | null, PlanItem[]>();
  for (const i of items) {
    const arr = groups.get(i.siteId) ?? [];
    arr.push(i);
    groups.set(i.siteId, arr);
  }
  const order = (id: string | null) => (id ? siteById.get(id)?.order ?? 999 : 1000);
  const remaining = new Set(groups.keys());
  const stops: PlanStop[] = [];
  let prev = startSite;
  /** Päivän ensimmäinen kohde: tehty käynti tai suunnitelman ensimmäinen */
  let firstSite = dayFirstSite;

  const pushStop = (siteId: string | null) => {
    const its = groups.get(siteId)!;
    its.sort((a, b) => Number(b.running) - Number(a.running) || PRIORITY[a.reason] - PRIORITY[b.reason]);
    const isCurrent = siteId !== null && siteId === currentSite;
    // Muu aika (välineet ym.) suhteessa työn määrään: lyhyellä käynnillä (esim. pelkkä aula) sitä ei ole enempää kuin itse työtä
    const workMin = its.reduce((a, i) => a + i.estimateMin, 0);
    const windows = its.filter((i) => !i.done).map((i) => itemWindow(i, date)).filter((w) => !!w);
    const window = windows.length
      ? { start: Math.min(...windows.map((w) => w.start)), end: Math.min(...windows.map((w) => w.end)) }
      : undefined;
    stops.push({
      siteId,
      siteName: siteId ? siteById.get(siteId)?.name ?? '?' : 'Muut työt',
      travelMin: isCurrent || siteId === null ? 0 : est.travel(prev, siteId),
      overheadMin: isCurrent || siteId === null ? 0 : Math.min(est.overhead(siteId, date), workMin),
      items: its,
      estStart: 0,
      estEnd: 0,
      isCurrent,
      window,
      late: false,
    });
    remaining.delete(siteId);
    if (siteId !== null) prev = siteId;
    firstSite ??= siteId;
  };

  // Saman osoitteen talot (esim. Valssikatu 7 A-B ja C-D) peräkkäin: tavallisessa järjestyksessä, lounaspaikka viimeisenä
  const addressOf = (id: string) => siteById.get(id)?.reportAs ?? id;
  const groupOf = (id: string) =>
    [...remaining]
      .filter((r): r is string => r !== null && addressOf(r) === addressOf(id))
      .sort((a, b) => Number(!!siteById.get(a)?.lunchSpot) - Number(!!siteById.get(b)?.lunchSpot) || order(a) - order(b));
  const pushGroup = (id: string) => {
    for (const r of groupOf(id)) pushStop(r);
  };

  if (currentSite && remaining.has(currentSite)) {
    pushStop(currentSite);
    pushGroup(currentSite);
  }
  // Aikaikkunalliset kohteet (esim. toimisto klo 7–9) ensin, aikaisin ikkuna ensin
  const windowStart = (id: string | null) =>
    Math.min(...(groups.get(id) ?? []).map((i) => itemWindow(i, date)?.start ?? Infinity));
  [...remaining]
    .filter((r) => r !== null && windowStart(r) < Infinity)
    .sort((a, b) => windowStart(a) - windowStart(b))
    .forEach((r) => pushStop(r));
  // Loput kohteet: lyhin kävelyreitti (ei lähin naapuri kerrallaan, joka voi jättää viereisen kohteen
  // myöhemmäksi ja poukkoilla). Saman osoitteen talot ovat yksi pysähdys. Rästikohteet (esim. maanantailta
  // jäänyt aula) ovat päivän alussa, mutta niidenkin järjestys valitaan koko reitin mukaan.
  const units: string[][] = [];
  for (const r of [...remaining].filter((x): x is string => x !== null).sort((a, b) => order(a) - order(b) || a.localeCompare(b))) {
    if (units.some((u) => u.includes(r))) continue;
    units.push(groupOf(r));
  }
  if (units.length) {
    const hasOverdue = (id: string) => (groups.get(id) ?? []).some((i) => i.reason === 'overdue');
    const key = `${prev}|${firstSite}|${units.map((u) => u.join(',') + (u.some(hasOverdue) ? '!' : '')).join(';')}`;
    let best = cache?.get(key);
    if (!best) {
      best = shortestRoute(units, units.map((u) => u.some(hasOverdue)), siteById, prev, firstSite, learned);
      cache?.set(key, best);
    }
    // Saman osoitteen talot siinä järjestyksessä, joka on matkan varrella (lounaspaikka pysyy viimeisenä)
    const walk = (a: string, b: string) => walkMeters(siteById.get(a), siteById.get(b)) ?? UNKNOWN_DISTANCE_M;
    best.forEach((k, idx) => {
      let u = units[k];
      const next = idx + 1 < best!.length ? units[best![idx + 1]][0] : null;
      if (u.length > 1 && !u.some((id) => siteById.get(id)?.lunchSpot)) {
        const legs = (x: string[]) => (prev !== null ? walk(prev, x[0]) : 0) + (next !== null ? walk(x[x.length - 1], next) : 0);
        const rev = [...u].reverse();
        if (legs(rev) < legs(u)) u = rev;
      }
      for (const id of u) pushStop(id);
    });
  }
  if (remaining.has(null)) pushStop(null);
  return stops;
}

/**
 * Lyhin kävelyreitti pysähdysten (saman osoitteen talot yhtenä) läpi, tarkasti (dynaaminen ohjelmointi).
 * Hinta metreinä:
 * - kävelymatka edellisestä kohteesta (prev) ja pysähdysten välillä
 * - työmatka: päivä alkaa tai päättyy lähellä Sorvarinkatua (COMMUTE_LINE). Lyhyempi päistä lasketaan,
 *   joten reitti on A→B (kaukaa kohti katua tai kadulta poispäin) eikä poukkoile. Kun päivä on jo alkanut
 *   kadun läheltä, loppupää on vapaa.
 * - opittu järjestys ja kohdelistan järjestys vain pieninä lisinä (tasatilanteet)
 * Rästipysähdykset ovat reitin alussa. Palauttaa pysähdysten indeksit reittijärjestyksessä.
 */
export function shortestRoute(
  units: string[][],
  overdue: boolean[],
  siteById: Map<string, Site>,
  prev: string | null,
  dayFirst: string | null,
  learned: LearnedOrder = NO_LEARNED_ORDER,
): number[] {
  const n = units.length;
  const ord = units.map((u) => siteById.get(u[0])?.order ?? 999);
  if (n > MAX_EXACT_UNITS) return units.map((_, k) => k).sort((a, b) => Number(overdue[b]) - Number(overdue[a]) || ord[a] - ord[b]);
  const first = (k: number) => units[k][0];
  const last = (k: number) => units[k][units[k].length - 1];
  const walk = (a: string, b: string) => walkMeters(siteById.get(a), siteById.get(b)) ?? UNKNOWN_DISTANCE_M;
  const commute = (id: string | null) => (id === null ? undefined : commuteMeters(siteById.get(id)));
  const dist = units.map((_, i) => units.map((_, j) => (i === j ? 0 : walk(last(i), first(j)))));
  // pen[o][r]: o on yleensä ollut ennen r:ää, joten r ennen o:ta maksaa. Paino jaetaan kaikkien kohdeparien kesken.
  const siteCount = units.reduce((a, u) => a + u.length, 0);
  const pairs = (siteCount * (siteCount - 1)) / 2 - units.reduce((a, u) => a + (u.length * (u.length - 1)) / 2, 0);
  const pairM = pairs > 0 ? LEARNED_ORDER_TOTAL_M / pairs : 0;
  const pen = units.map((uo, o) =>
    units.map((ur, r) => (o === r || learned.days === 0 ? 0 : uo.reduce((s, a) => s + ur.reduce((t, b) => t + learned.before(a, b), 0), 0) * pairM)),
  );
  const habit = (fromOrd: number | null, r: number) => {
    if (fromOrd === null) return ord[r] * HABIT_M;
    const diff = ord[r] - fromOrd;
    return (diff >= 0 ? diff : diff + 50) * HABIT_M;
  };
  const overdueMask = overdue.reduce((m, o, k) => (o ? m | (1 << k) : m), 0);
  const allowed = (S: number, r: number) => overdue[r] || (S & overdueMask) === overdueMask;
  const learnedStep = (S: number, r: number) => {
    let p = 0;
    for (let o = 0; o < n; o++) if (o !== r && !(S & (1 << o))) p += pen[o][r];
    return p;
  };
  const prevOrd = prev !== null ? siteById.get(prev)?.order ?? 999 : null;
  const full = (1 << n) - 1;

  const solve = (init: (j: number) => number, end: (i: number) => number) => {
    const cost = new Float64Array((full + 1) * n).fill(Infinity);
    const from = new Int8Array((full + 1) * n).fill(-1);
    for (let j = 0; j < n; j++) {
      if (!allowed(0, j)) continue;
      cost[(1 << j) * n + j] = init(j) + learnedStep(0, j) + habit(prevOrd, j);
    }
    for (let S = 1; S <= full; S++) {
      for (let i = 0; i < n; i++) {
        const c = cost[S * n + i];
        if (c === Infinity) continue;
        for (let r = 0; r < n; r++) {
          if (S & (1 << r) || !allowed(S, r)) continue;
          const T = S | (1 << r);
          const nc = c + dist[i][r] + learnedStep(S, r) + habit(ord[i], r);
          if (nc < cost[T * n + r]) {
            cost[T * n + r] = nc;
            from[T * n + r] = i;
          }
        }
      }
    }
    let bestI = 0;
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      const c = cost[full * n + i] + end(i);
      if (c < best) {
        best = c;
        bestI = i;
      }
    }
    const path: number[] = [];
    let S = full;
    let i = bestI;
    while (i >= 0) {
      path.unshift(i);
      const p = from[S * n + i];
      S &= ~(1 << i);
      i = p;
    }
    return { path, cost: best };
  };

  if (prev !== null) {
    const fromPrev = (j: number) => walk(prev, first(j));
    const cStart = commute(dayFirst ?? prev);
    const end = (i: number) => {
      const c = commute(last(i));
      return cStart === undefined || c === undefined ? 0 : Math.min(cStart, c);
    };
    return solve(fromPrev, end).path;
  }
  // Päivä ei ole alkanut: joko aloitetaan kadun läheltä tai lopetetaan sen lähelle
  const startNear = solve((j) => commute(first(j)) ?? 0, () => 0);
  const endNear = solve(() => 0, (i) => commute(last(i)) ?? 0);
  return (endNear.cost < startNear.cost ? endNear : startNear).path;
}
