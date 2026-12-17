import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, normalizeSettings, type Task, type TaskLog, type Weekday, type WorkDay } from '../db/schema';
import { MIN, atTime } from '../lib/dates';
import { buildContext, periodOf, type Snapshot } from './context';
import { taskStatus } from './obligations';
import { QUICK_MIN, planDay } from './planDay';

// Viikko 50/2026: ma 7.12. … pe 11.12.
const MON = '2026-12-07';
const TUE = '2026-12-08';
const WED = '2026-12-09';
const THU = '2026-12-10';
const FRI = '2026-12-11';

function task(id: string, siteId: string, p: Partial<Task> = {}): Task {
  return {
    id,
    siteId,
    name: id,
    frequency: { type: 'weekly', times: 1 },
    preferredDays: [],
    allowedDays: [1, 2, 3, 4, 5],
    holidayPolicy: 'reschedule',
    estimateMin: 20,
    active: true,
    order: 0,
    ...p,
  };
}

function weekly(id: string, siteId: string, times: number, days: Weekday[], p: Partial<Task> = {}): Task {
  return task(id, siteId, {
    frequency: { type: 'weekly', times },
    preferredDays: days,
    holidayPolicy: times >= 2 ? 'skip' : 'reschedule',
    ...p,
  });
}

function done(taskId: string, siteId: string, date: string, minutes?: number): TaskLog {
  const start = atTime(date, '08:00');
  return {
    id: `${taskId}-${date}`,
    date,
    taskId,
    siteId,
    segments: minutes ? [{ start, end: start + minutes * 60_000 }] : [],
    done: true,
    doneAt: start + (minutes ?? 1) * 60_000,
  };
}

function snap(tasks: Task[], logs: TaskLog[] = [], days: WorkDay[] = []): Snapshot {
  return {
    settings: DEFAULT_SETTINGS,
    sites: [
      { id: 'A', name: 'Kohde A', order: 1 },
      { id: 'B', name: 'Kohde B', order: 2 },
      { id: 'C', name: 'Kohde C', order: 3 },
    ],
    tasks,
    logs,
    visits: [],
    days,
    extras: [],
  };
}

const planned = (s: Snapshot, date: string) =>
  planDay(s, date, atTime(date, '07:00'))
    .stops.flatMap((st) => st.items)
    .map((i) => `${i.id}:${i.reason}`);

describe('jaksot', () => {
  it('joka 2. kk -työ tehdään vain omina kuukausinaan (joulu, helmi, …)', () => {
    const t = task('x', 'A', { frequency: { type: 'monthly', everyMonths: 2, anchorMonth: 12 } });
    expect(periodOf(t, '2026-12-04')).toEqual({ start: '2026-12-01', end: '2026-12-31', active: true });
    expect(periodOf(t, '2026-11-10')).toEqual({ start: '2026-11-01', end: '2026-11-30', active: false });
    expect(periodOf(t, '2027-01-15').active).toBe(false);
    expect(periodOf(t, '2027-02-15').active).toBe(true);
    const ctx = buildContext(snap([t]));
    expect(taskStatus(t, '2026-11-10', ctx).required).toBe(0);
    expect(taskStatus(t, '2026-12-07', ctx).required).toBe(1);
  });
});

describe('velvoitteet', () => {
  it('3x/vk aula: ma tekemättä → ti rästinä, ke ja pe normaalisti', () => {
    const aula = weekly('aula', 'A', 3, [1, 3, 5]);
    expect(planned(snap([aula]), TUE)).toEqual(['aula:overdue']);
    // ti tehty rästinä → ke tavallinen, ei enää rästiä
    expect(planned(snap([aula], [done('aula', 'A', TUE)]), WED)).toEqual(['aula:today']);
  });

  it('itsenäisyyspäivä: aula 3x → 2x, 1x/vk-työ siirtyy muille päiville', () => {
    // Viikko 49/2025: itsenäisyyspäivä la, joten käytetään vuotta 2024 (pe 6.12.)
    const aula = weekly('aula', 'A', 3, [1, 3, 5]);
    const pesula = weekly('pesula', 'A', 1, [5]);
    const ctx = buildContext(snap([aula, pesula]));
    expect(taskStatus(aula, '2024-12-02', ctx).required).toBe(2);
    expect(taskStatus(pesula, '2024-12-02', ctx).required).toBe(1);
    // to 5.12. on pesulan viimeinen mahdollinen päivä
    expect(planned(snap([aula, pesula]), '2024-12-05')).toContain('pesula:forced');
  });

  it('sairaspäivän työt eivät kasaannu rästiksi', () => {
    const aula = weekly('aula', 'A', 3, [1, 3, 5]);
    const s = snap([aula], [], [{ date: MON, status: 'sick', pauses: [] }]);
    const ctx = buildContext(s);
    expect(taskStatus(aula, TUE, ctx).required).toBe(2);
    expect(planned(s, TUE)).toEqual([]);
  });

  it('2x/vk sauna ti/to: jos ti jää väliin, se tehdään ke', () => {
    const sauna = weekly('sauna', 'A', 2, [2, 4], { allowedDays: [2, 3, 4] });
    expect(planned(snap([sauna]), WED)).toEqual(['sauna:overdue']);
    expect(planned(snap([sauna]), MON)).toEqual([]);
  });
});

describe('linkitetyt kk-työt', () => {
  it('jaksottainen pesula tehdään samana päivänä kuin viikkopesula', () => {
    const pesula = weekly('pesula', 'A', 1, [2]);
    const jakso = task('jakso', 'A', {
      frequency: { type: 'monthly', everyMonths: 2, anchorMonth: 12 },
      linkedTaskId: 'pesula',
    });
    // Tavallisena päivänä molemmat yhdessä
    expect(planned(snap([pesula, jakso]), TUE).sort()).toEqual(['jakso:linked', 'pesula:today']);
    // Kevyenä päivänä pesula voidaan tehdä etuajassa – jaksosiivous kulkee mukana
    expect(planned(snap([pesula, jakso]), MON).sort()).toEqual(['jakso:linked', 'pesula:fill']);
    // Ilman pohjatyötä jaksosiivousta ei ajoiteta erikseen
    const busy = weekly('busy', 'B', 3, [1, 3, 5], { estimateMin: 380 });
    expect(planned(snap([pesula, jakso, busy]), MON)).toEqual(['busy:today']);
  });
});

describe('kuormitus', () => {
  it('kevyt päivä täytetään joustavilla töillä', () => {
    const aula = weekly('aula', 'A', 3, [1, 3, 5], { estimateMin: 60 });
    const flex = Array.from({ length: 10 }, (_, i) => task(`f${i}`, i % 2 ? 'B' : 'C', { estimateMin: 40 }));
    const plan = planDay(snap([aula, ...flex]), MON, atTime(MON, '07:00'));
    expect(plan.load).toBeGreaterThanOrEqual(DEFAULT_SETTINGS.targetLoadMin);
    expect(plan.load).toBeLessThanOrEqual(DEFAULT_SETTINGS.targetLoadMax);
    expect(plan.slackMin).toBeGreaterThanOrEqual(0);
  });

  it('ylikuormassa 1x/vk-työt siirtyvät, pakolliset pysyvät', () => {
    const big = weekly('big', 'A', 3, [1, 3, 5], { estimateMin: 300 });
    const one = weekly('one', 'B', 1, [1], { estimateMin: 200 });
    const plan = planDay(snap([big, one]), MON, atTime(MON, '07:00'));
    expect(plan.stops.flatMap((s) => s.items).map((i) => i.id)).toEqual(['big']);
    expect(plan.deferred.map((i) => i.id)).toEqual(['one']);
  });

  it('kestoarvio oppii kellotuksista', () => {
    const t = weekly('t', 'A', 1, [5], { estimateMin: 20 });
    const logs = [MON, TUE, WED, THU].map((d, i) => ({ ...done('t', 'A', d, 30 + i), date: `2026-11-${10 + i}` }));
    const plan = planDay(snap([t], logs), FRI, atTime(FRI, '07:00'));
    const item = plan.stops[0].items[0];
    expect(item.estimateMin).toBeGreaterThan(30);
    expect(item.estimateMin).toBeLessThan(34);
  });
});

describe('päivän kello', () => {
  it('poissaolo siirtää päivän loppua', () => {
    const start = atTime(MON, '07:05');
    const s = snap([], [], [
      { date: MON, start, pauses: [{ type: 'away', start: atTime(MON, '10:00'), end: atTime(MON, '11:00') }] },
    ]);
    const plan = planDay(s, MON, atTime(MON, '12:00'));
    expect(plan.dayEnd).toBe(atTime(MON, '16:05'));
  });
});

describe('valmistumisaika', () => {
  it('työn jälkeen jäävä tauko ei venytä valmistumista taukoaikaan asti', () => {
    const t = weekly('t', 'A', 1, [1], { estimateMin: 60 });
    const plan = planDay(snap([t]), MON, atTime(MON, '07:00'));
    // 5 min siirtymä + 60 min työ = 8:05, sen jälkeen tauot yhteensä 60 min = 9:05
    expect(plan.finishAt).toBe(atTime(MON, '09:05'));
    expect(plan.stops[0].items[0].reason).toBe('today');
  });

  it('päivän lopussa jäljellä olevaa taukoa ei pakoteta työajan yli', () => {
    // Taukoa pidetty 10 min (ei vielä lounasta), 50 min jäljellä, eikä töitä enää ole
    const s = snap([], [], [
      { date: MON, start: atTime(MON, '07:00'), pauses: [{ type: 'break', start: atTime(MON, '11:00'), end: atTime(MON, '11:10') }] },
    ]);
    const after = planDay(s, MON, atTime(MON, '15:10'));
    expect(after.now).toBeGreaterThan(after.dayEnd);
    expect(after.timeline.filter((e) => e.kind === 'break')).toHaveLength(0);
    // Ylitys on vain todellinen myöhästyminen, ei taukoa
    expect(after.slackMin).toBe((after.dayEnd - after.now) / MIN);

    // Vähän ennen loppua tauko lyhenee työajan loppuun
    const before = atTime(MON, '14:50');
    const plan = planDay(s, MON, before);
    const breaks = plan.timeline.filter((e) => e.kind === 'break');
    expect(breaks).toHaveLength(1);
    expect(breaks[0].kind === 'break' && breaks[0].brk.min).toBe(Math.floor((plan.dayEnd - before) / MIN));
    expect(plan.finishAt).toBeLessThanOrEqual(plan.dayEnd);
    expect(plan.slackMin).toBeGreaterThanOrEqual(0);
  });

  it('1x/vk-työ ilman kiinteää päivää ei ole "tarvitaan"', () => {
    const t = task('vapaa', 'A');
    expect(planned(snap([t]), MON)).toEqual(['vapaa:fill']);
  });
});

describe('viikonpäiväkohtainen kesto', () => {
  it('perjantain kevyempi kierros opitaan erikseen', () => {
    const t = weekly('portaat', 'A', 3, [1, 3, 5], { estimateMin: 60 });
    // Ma/ke ~60 min, pe ~20 min (marraskuun viikot)
    const days = ['2026-11-16', '2026-11-18', '2026-11-20', '2026-11-23', '2026-11-25', '2026-11-27'];
    const mins = [60, 62, 20, 58, 61, 22];
    const logs = days.map((d, i) => ({ ...done('portaat', 'A', d, mins[i]), id: `p${i}`, date: d, doneAt: atTime(d, '09:00') }));
    const friday = planDay(snap([t], logs), FRI, atTime(FRI, '07:00')).stops[0].items[0];
    const monday = planDay(snap([t], logs), MON, atTime(MON, '07:00')).stops[0].items[0];
    expect(friday.estimateMin).toBeLessThan(25);
    expect(monday.estimateMin).toBeGreaterThan(55);
  });
});

describe('välikuukausi', () => {
  it('jaksottaista pesulaa ei ehdoteta marraskuussa', () => {
    const pesula = weekly('pesula', 'A', 1, [2]);
    const jakso = task('jakso', 'A', {
      frequency: { type: 'monthly', everyMonths: 2, anchorMonth: 12 },
      linkedTaskId: 'pesula',
    });
    expect(planned(snap([pesula, jakso]), '2026-11-10')).toEqual(['pesula:today']);
  });
});

describe('plus-kierros', () => {
  const porras = (site: string) => weekly(`porras${site}`, site, 3, [1, 3, 5], { estimateMin: 60 });
  const plus = (site: string) =>
    task(`plus${site}`, site, {
      frequency: { type: 'monthly', everyMonths: 1 },
      allowedDays: [1, 3],
      linkedTaskId: `porras${site}`,
      estimateMin: 30,
    });

  it('tehdään porrashuoneiden kanssa ma tai ke, ei pe', () => {
    expect(planned(snap([porras('A'), plus('A')]), MON).sort()).toEqual(['plusA:linked', 'porrasA:today']);
    const monWed = [done('porrasA', 'A', MON), done('porrasA', 'A', WED)];
    expect(planned(snap([porras('A'), plus('A')], monWed), FRI).map((x) => x.split(':')[0])).toEqual(['porrasA']);
  });

  it('usean kohteen plussat jakautuvat eri päiville, jos päivä täyttyy', () => {
    const tasks = ['A', 'B', 'C'].flatMap((s) => [weekly(`porras${s}`, s, 3, [1, 3, 5], { estimateMin: 110 }), plus(s)]);
    const mon = planned(snap(tasks), MON);
    expect(mon.filter((x) => x.startsWith('porras'))).toHaveLength(3);
    expect(mon.filter((x) => x.startsWith('plus')).length).toBeLessThan(3);
  });
});

describe('joka toinen viikko + aamun aikaikkuna (Kulmakauppa)', () => {
  const kauppa = (anchor = '2026-11-30') =>
    task('kauppa', 'C', {
      frequency: { type: 'weekly', times: 1, everyWeeks: 2, anchorDate: anchor },
      preferredDays: [1],
      allowedDays: [1, 2],
      timeWindow: { start: '07:00', end: '09:00' },
      substituteCovers: false,
      estimateMin: 45,
    });
  const aula = weekly('aula', 'A', 3, [1, 3, 5], { estimateMin: 30 });

  it('käyntiviikot vuorottelevat', () => {
    const ctx = buildContext(snap([kauppa()]));
    expect(taskStatus(kauppa(), '2026-12-07', ctx).required).toBe(0);
    expect(taskStatus(kauppa(), '2026-12-14', ctx).required).toBe(1);
    expect(taskStatus(kauppa(), '2026-12-28', ctx).required).toBe(1);
    expect(taskStatus(kauppa(), '2027-01-04', ctx).required).toBe(0);
  });

  it('sijoitetaan päivän ensimmäiseksi klo 7 alkaen', () => {
    const day = '2026-12-14';
    const plan = planDay(snap([aula, kauppa()]), day, atTime(day, '06:50'));
    expect(plan.stops[0].siteId).toBe('C');
    expect(plan.stops[0].estStart).toBeGreaterThanOrEqual(atTime(day, '07:00'));
    expect(plan.stops[0].late).toBe(false);
    expect(planned(snap([aula, kauppa()]), '2026-12-07')).toEqual(['aula:today']);
  });

  it('varoittaa, jos aloitus menee klo 9 yli', () => {
    const day = '2026-12-14';
    const plan = planDay(snap([kauppa()]), day, atTime(day, '09:30'));
    expect(plan.stops[0].late).toBe(true);
  });

  it('arkipyhämaanantai → tiistaiaamu', () => {
    // 2. pääsiäispäivä ma 29.3.2027
    expect(planned(snap([kauppa('2027-03-29')]), '2027-03-30')).toEqual(['kauppa:forced']);
  });

  it('sairas maanantaina → tiistaiaamu (ei tuuraajaa)', () => {
    const s = snap([kauppa()], [], [{ date: '2026-12-14', status: 'sick', pauses: [] }]);
    expect(planned(s, '2026-12-15')).toEqual(['kauppa:forced']);
  });

  it('ei siirry myöhemmäksi ylikuormassa', () => {
    const big = weekly('big', 'A', 3, [1, 3, 5], { estimateMin: 420 });
    const plan = planDay(snap([big, kauppa()]), '2026-12-14', atTime('2026-12-14', '07:00'));
    expect(plan.deferred.map((i) => i.id)).not.toContain('kauppa');
    expect(plan.stops[0].items[0].id).toBe('kauppa');
  });
});

describe('joustava plus', () => {
  it('ei muutu pakolliseksi kuun lopussa ilman pohjatyötä', () => {
    const sauna = weekly('sauna', 'A', 1, [2]);
    const plus = task('splus', 'A', { frequency: { type: 'monthly', everyMonths: 1 }, linkedTaskId: 'sauna', soft: true, estimateMin: 20 });
    const hard = task('hard', 'A', { frequency: { type: 'monthly', everyMonths: 1 }, linkedTaskId: 'sauna', estimateMin: 20 });
    // to 31.12.2026: kuun viimeinen päivä, sauna tehty jo tiistaina
    const logs = [done('sauna', 'A', '2026-12-29')];
    const ids = planned(snap([sauna, plus, hard], logs), '2026-12-31').map((x) => x.split(':')[0]);
    expect(ids).toContain('hard');
    expect(ids).not.toContain('splus');
    // saunavuoron kanssa ehdotetaan normaalisti
    expect(planned(snap([sauna, plus]), '2026-12-08').sort()).toEqual(['sauna:today', 'splus:linked']);
  });
});

describe('yhteinen taukoaika', () => {
  it('vanhat erilliset tauot muunnetaan yhdeksi kokonaisajaksi', () => {
    expect(normalizeSettings({ breakCount: 2, breakMin: 15, lunchMin: 30 } as never).pauseMin).toBe(60);
    expect(normalizeSettings({ pauseMin: 45 }).pauseMin).toBe(45);
    expect(normalizeSettings({}).pauseMin).toBe(60);
  });

  it('pidetty tauko vähennetään budjetista, loput varataan', () => {
    const t = weekly('t', 'A', 1, [1], { estimateMin: 300 });
    const start = atTime(MON, '07:00');
    const tauko = { type: 'break' as const, start: atTime(MON, '09:00'), end: atTime(MON, '09:10') };
    const s = snap([t], [], [{ date: MON, start, pauses: [tauko] }]);
    const plan = planDay(s, MON, atTime(MON, '09:30'));
    const breaks = plan.timeline.filter((e) => e.kind === 'break');
    expect(breaks).toHaveLength(1);
    expect(breaks[0].kind === 'break' && breaks[0].brk.min).toBe(50);
  });

  it('kun lounas on pidetty, budjetin loppua ei suunnitella', () => {
    const t = weekly('t', 'A', 1, [1], { estimateMin: 300 });
    const start = atTime(MON, '07:00');
    const lounas = { type: 'break' as const, start: atTime(MON, '10:30'), end: atTime(MON, '11:00') };
    const s = snap([t], [], [{ date: MON, start, pauses: [lounas] }]);
    const plan = planDay(s, MON, atTime(MON, '11:05'));
    expect(plan.timeline.filter((e) => e.kind === 'break')).toHaveLength(0);
    // Taukoaika vapautuu työlle
    expect(plan.availableMin).toBe((plan.dayEnd - atTime(MON, '11:05')) / MIN);
    // Käynnissä olevan tauon aikana loppu varataan edelleen heti
    const onBreak = planDay({ ...s, days: [{ date: MON, start, pauses: [lounas, { type: 'break', start: atTime(MON, '13:00') }] }] }, MON, atTime(MON, '13:05'));
    expect(onBreak.timeline.filter((e) => e.kind === 'break')).toHaveLength(1);
  });

  it('suunnitelma varautuu toteutuneisiin taukoihin, jos ne ovat olleet asetusta pidempiä', () => {
    const day = (date: string, min: number): WorkDay => ({
      date,
      start: atTime(date, '07:00'),
      end: atTime(date, '15:00'),
      pauses: [{ type: 'break', start: atTime(date, '11:00'), end: atTime(date, '11:00') + min * MIN }],
    });
    const t = weekly('t', 'A', 1, [5], { estimateMin: 600 });
    // kaksi päivää ei vielä riitä
    expect(planDay(snap([t], [], [day(TUE, 80), day(WED, 75)]), FRI, atTime(FRI, '07:00')).pauseMin).toBe(60);
    const plan = planDay(snap([t], [], [day(MON, 59), day(TUE, 80), day(WED, 75), day(THU, 70)]), FRI, atTime(FRI, '07:00'));
    expect(plan.pauseMin).toBe(73);
    const brk = plan.timeline.find((e) => e.kind === 'break');
    expect(brk?.kind === 'break' && brk.brk.min).toBe(73);
    // lyhyemmät tauot eivät alita asetusta
    expect(planDay(snap([t], [], [day(MON, 30), day(TUE, 40), day(WED, 45)]), FRI, atTime(FRI, '07:00')).pauseMin).toBe(60);
  });

  it('kun koko budjetti on käytetty, taukoa ei enää varata', () => {
    const start = atTime(MON, '07:00');
    const s = snap([weekly('t', 'A', 1, [1])], [], [
      { date: MON, start, pauses: [{ type: 'break', start: atTime(MON, '11:00'), end: atTime(MON, '12:00') }] },
    ]);
    const plan = planDay(s, MON, atTime(MON, '12:05'));
    expect(plan.timeline.filter((e) => e.kind === 'break')).toHaveLength(0);
  });
});

describe('plus 30 pv edellisestä (lisätäppä)', () => {
  const porras = weekly('porras', 'A', 3, [1, 3, 5], { estimateMin: 60 });
  const plus = task('plus', 'A', {
    frequency: { type: 'interval', days: 30 },
    allowedDays: [1, 3],
    linkedTaskId: 'porras',
    soft: true,
    estimateMin: 30,
  });

  it('ehdotetaan vasta kun 30 pv on kulunut, kuukauden vaihteesta riippumatta', () => {
    // edellinen plus 30.11. → ei vielä ma 7.12. (7 pv), vaikka kuukausi vaihtui
    const prev = [done('plus', 'A', '2026-11-30')];
    expect(planned(snap([porras, plus], prev), MON)).toEqual(['porras:today']);
    // 30 pv: ke 30.12.
    expect(planned(snap([porras, plus], prev), '2026-12-30').map((x) => x.split(':')[0]).sort()).toEqual(['plus', 'porras']);
  });

  it('ei koskaan pakollinen eikä ehdoteta perjantaille', () => {
    const prev = [done('plus', 'A', '2026-10-01')];
    const ids = planned(snap([porras, plus], [...prev, done('porras', 'A', MON), done('porras', 'A', WED)]), FRI);
    expect(ids.map((x) => x.split(':')[0])).toEqual(['porras']);
  });

  it('väli lasketaan viimeisimmästä kerrasta', () => {
    const ctx = buildContext(snap([plus], [done('plus', 'A', '2026-11-20')]));
    const st = taskStatus(plus, '2026-12-14', ctx);
    expect(st.daysSince).toBe(24);
    expect(st.remaining).toBe(0);
    expect(taskStatus(plus, '2026-12-21', ctx).remaining).toBe(1);
  });
});

describe('Aamu-sauna torstaisin', () => {
  const sauna = () => weekly('sauna', 'A', 1, [4], { allowedDays: [4, 5] });

  it('ei ehdoteta ma–ke, torstaina tehtävänä', () => {
    for (const d of [MON, TUE, WED]) expect(planned(snap([sauna()]), d)).toEqual([]);
    expect(planned(snap([sauna()]), THU)).toEqual(['sauna:today']);
  });

  it('jos torstai jää väliin, perjantaina rästinä', () => {
    expect(planned(snap([sauna()]), FRI)).toEqual(['sauna:overdue']);
    expect(planned(snap([sauna()], [done('sauna', 'A', THU)]), FRI)).toEqual([]);
  });

  it('jouluviikolla (to ja pe pyhiä) tarkastetaan ma–ke, viimeistään ke', () => {
    const ctx = buildContext(snap([sauna()]));
    expect(taskStatus(sauna(), '2026-12-21', ctx)).toMatchObject({ required: 1, anyDay: true, remainingWorkDays: 3 });
    expect(taskStatus(sauna(), THU, ctx).anyDay).toBe(false);
    expect(planned(snap([sauna()]), '2026-12-21')).toEqual(['sauna:needed']);
    expect(planned(snap([sauna()]), '2026-12-23')).toEqual(['sauna:forced']);
    expect(planned(snap([sauna()], [done('sauna', 'A', '2026-12-22')]), '2026-12-23')).toEqual([]);
  });
});

describe('työaika lopussa (ei ylitöitä)', () => {
  // Päivä alkoi 7:00, päättyy 15:00 (+ varttia loppuun saattamiseen)
  const started = (visits: Snapshot['visits'] = []) => {
    const s = snap(
      [
        weekly('aula', 'A', 3, [1, 3, 5]), // pakollinen tiistaina rästinä
        task('pesula', 'B'), // joustava 1x/vk
        task('kaytava', 'C', { estimateMin: 40 }),
      ],
      [],
      [{ date: TUE, start: atTime(TUE, '07:00'), pauses: [{ type: 'break', start: atTime(TUE, '11:00'), end: atTime(TUE, '12:00') }] }],
    );
    return { ...s, visits };
  };

  it('työajan jälkeen ei ehdoteta uusia käyntejä eikä "jos aikaa jää" -töitä', () => {
    const plan = planDay(started(), TUE, atTime(TUE, '15:10'));
    expect(plan.timeline.filter((e) => e.kind === 'stop')).toEqual([]);
    expect(plan.suggestions).toEqual([]);
    expect(plan.deferred.map((i) => i.id)).toEqual(['aula']);
  });

  it('käynnissä olevan käynnin saa tehdä loppuun', () => {
    const plan = planDay(started([{ id: 'v', date: TUE, siteId: 'A', start: atTime(TUE, '14:40') }]), TUE, atTime(TUE, '15:05'));
    expect(plan.stops.map((s) => s.siteId)).toEqual(['A']);
  });

  it('työ suunnitellaan vain, jos se päättyy työajan sisällä', () => {
    const at1430 = planDay(started(), TUE, atTime(TUE, '14:30'));
    expect(at1430.stops.map((s) => s.siteId)).toEqual(['A']); // aula 20 min + siirtymä → n. 14:55
    expect(at1430.finishAt).toBeLessThanOrEqual(at1430.dayEnd);
    expect(planDay(started(), TUE, atTime(TUE, '14:40')).stops).toEqual([]); // päättyisi n. 15:05
  });

  it('käynnillä: aloitettu työ tehdään loppuun, aloittamatonta ei suunnitella yli työajan', () => {
    const s = started([{ id: 'v', date: TUE, siteId: 'A', start: atTime(TUE, '14:30') }]);
    s.tasks.push(weekly('porras', 'A', 3, [1, 3, 5], { estimateMin: 30 }));
    s.logs.push({ id: 'l', date: TUE, taskId: 'aula', siteId: 'A', visitId: 'v', segments: [{ start: atTime(TUE, '14:35') }], done: false });
    const plan = planDay(s, TUE, atTime(TUE, '14:50'));
    expect(plan.stops[0].items.map((i) => i.id)).toEqual(['aula']);
    expect(plan.deferred.map((i) => i.id)).toContain('porras');
  });
});

describe('plus ilman omaa käyntiä', () => {
  it('kun pohjatyö on tehty ja kohteesta lähdetty, plussaa ei suunnitella omaksi käynniksi', () => {
    const porras = weekly('porras', 'A', 2, [2, 4]);
    const plus = task('plus', 'A', { frequency: { type: 'interval', days: 30 }, linkedTaskId: 'porras', soft: true, estimateMin: 30, allowedDays: [2, 4] });
    const s = { ...snap([porras, plus], [done('porras', 'A', TUE, 45)]), visits: [{ id: 'v', date: TUE, siteId: 'A', start: atTime(TUE, '08:00'), end: atTime(TUE, '09:00') }] };
    expect(planned(s, TUE)).toEqual([]);
    // Käynnin aikana plus näkyy yhä ehdotuksena
    const open = { ...s, visits: [{ id: 'v', date: TUE, siteId: 'A', start: atTime(TUE, '08:00') }] };
    expect(planned(open, TUE)).toEqual(['plus:linked']);
  });
});

describe('viikon työaikapankki', () => {
  const day = (date: string, start: string, end: string, away?: [string, string]): WorkDay => ({
    date,
    start: atTime(date, start),
    end: atTime(date, end),
    pauses: away ? [{ type: 'away', start: atTime(date, away[0]), end: atTime(date, away[1]) }] : [],
  });

  it('maanantain ylityö lyhentää tiistaita', () => {
    const s = snap([], [], [day(MON, '07:00', '15:25'), { date: TUE, start: atTime(TUE, '07:00'), pauses: [] }]);
    const plan = planDay(s, TUE, atTime(TUE, '08:00'));
    expect(plan.bankMin).toBe(25);
    expect(plan.dayEnd).toBe(atTime(TUE, '14:35'));
  });

  it('poissaolo ei ole ylityötä, ja lyhyempi päivä pidentää seuraavaa', () => {
    const s = snap([], [], [day(MON, '07:00', '16:00', ['10:00', '11:00']), day(TUE, '07:00', '14:40')]);
    expect(planDay(s, WED, atTime(WED, '07:00')).bankMin).toBe(-20);
  });

  it('edellinen viikko ei vaikuta', () => {
    const s = snap([], [], [day('2026-12-04', '07:00', '16:00')]);
    expect(planDay(s, MON, atTime(MON, '07:00')).bankMin).toBe(0);
  });
});

describe('aulan siirto rästin jälkeen', () => {
  // Raskas työ täyttää keskiviikon (voi siirtyä torstaille, joten ei viikon viimeinen mahdollisuus)
  const iso = () => task('iso', 'B', { preferredDays: [3], allowedDays: [3, 4], estimateMin: 400 });
  const aula = () => weekly('aula', 'A', 3, [1, 3, 5]);

  it('ma:n rästi tehtiin ti → ke:n aulan voi siirtää ylikuormassa', () => {
    const plan = planDay(snap([aula(), iso()], [done('aula', 'A', TUE)]), WED, atTime(WED, '07:00'));
    expect(plan.deferred.map((i) => i.id)).toContain('aula');
  });

  it('ma tehty ajallaan → ke:n aula pysyy suunnitelmassa', () => {
    const plan = planDay(snap([aula(), iso()], [done('aula', 'A', MON)]), WED, atTime(WED, '07:00'));
    expect(plan.deferred.map((i) => i.id)).not.toContain('aula');
  });

  it('siirretty aula on torstaina pakollinen', () => {
    expect(planned(snap([aula()], [done('aula', 'A', TUE)]), THU)).toEqual(['aula:overdue']);
  });
});

describe('lounaspaikka', () => {
  const withLunch = (s: Snapshot, ...ids: string[]): Snapshot => ({ ...s, sites: s.sites.map((x) => (ids.includes(x.id) ? { ...x, lunchSpot: true } : x)) });
  const breakEntry = (p: ReturnType<typeof planDay>) => p.timeline.find((e) => e.kind === 'break');

  it('tauko pidetään lounaspaikkaan saavuttaessa, ennen sen töitä', () => {
    // A ja B ennen C:tä: C:hen saavutaan n. klo 11, töiden jälkeen olisi jo n. klo 13
    const s = withLunch(snap([task('a', 'A', { estimateMin: 120, allowedDays: [3] }), task('b', 'B', { estimateMin: 120, allowedDays: [3] }), task('c', 'C', { estimateMin: 150, allowedDays: [3] })]), 'C');
    const plan = planDay(s, WED, atTime(WED, '07:00'));
    const i = plan.timeline.findIndex((e) => e.kind === 'stop' && e.stop.siteId === 'C');
    const brk = plan.timeline[i - 1];
    const stop = plan.timeline[i];
    expect(brk.kind === 'break' && brk.brk.siteName).toBe('Kohde C');
    expect(brk.kind === 'break' && stop.kind === 'stop' && brk.brk.at).toBe(stop.kind === 'stop' ? stop.stop.estStart : -1);
    // käynti sisältää lounaan ja työt
    expect(stop.kind === 'stop' && (stop.stop.estEnd - stop.stop.estStart) / MIN).toBe(60 + 150);
    expect(plan.timeline.filter((e) => e.kind === 'break')).toHaveLength(1);
  });

  it('lounaspaikka valitaan saapumisajan mukaan: tauko alkaa lähellä puoltapäivää', () => {
    const s = withLunch(snap([task('a', 'A', { estimateMin: 120, allowedDays: [3] }), task('b', 'B', { estimateMin: 120, allowedDays: [3] }), task('c', 'C', { estimateMin: 60, allowedDays: [3] })]), 'C');
    const plan = planDay(s, WED, atTime(WED, '07:00'));
    const brk = breakEntry(plan);
    // A ja B (4 h + siirtymät) ennen C:tä veisivät lounaan klo 11:n jälkeen; yksi kohde ennen → n. klo 9–11
    expect(brk?.kind === 'break' && brk.brk.at).toBeGreaterThanOrEqual(atTime(WED, '09:00'));
    expect(brk?.kind === 'break' && brk.brk.at).toBeLessThanOrEqual(atTime(WED, '11:30'));
  });

  it('jos lounaspaikassa ei ole töitä, suunnitellaan pelkkä lounaskäynti', () => {
    const s = withLunch(snap([task('a', 'A', { estimateMin: 120, allowedDays: [3] }), task('b', 'B', { estimateMin: 120, allowedDays: [3] })]), 'C');
    const plan = planDay(s, WED, atTime(WED, '07:00'));
    const c = plan.stops.find((x) => x.siteId === 'C');
    expect(c).toMatchObject({ lunch: true, items: [] });
    const brk = breakEntry(plan);
    expect(brk?.kind === 'break' && brk.brk.siteName).toBe('Kohde C');
    // lounas lähempänä klo 11:tä kuin klo 9:ää
    expect(brk?.kind === 'break' && brk.brk.at).toBeGreaterThan(atTime(WED, '10:30'));
  });

  it('lounas lounaspaikan töiden jälkeen, jos se osuu lähemmäs tavallista ajankohtaa', () => {
    const s = withLunch(snap([task('a', 'A', { estimateMin: 30, allowedDays: [3] }), task('c', 'C', { estimateMin: 150, allowedDays: [3] })]), 'C');
    const plan = planDay(s, WED, atTime(WED, '07:00'));
    const c = plan.stops.find((x) => x.siteId === 'C')!;
    expect(c).toMatchObject({ lunch: true, lunchAfter: true });
    const i = plan.timeline.findIndex((e) => e.kind === 'stop' && e.stop.siteId === 'C');
    const brk = plan.timeline[i + 1];
    expect(brk.kind === 'break' && brk.brk.siteName).toBe('Kohde C');
    expect(brk.kind === 'break' && brk.brk.at).toBe(c.estEnd - (brk.kind === 'break' ? brk.brk.min : 0) * MIN);
    expect(plan.timeline.filter((e) => e.kind === 'break')).toHaveLength(1);
  });

  it('jo pidetyn lounaan jälkeen lounaspaikkaan ei palata', () => {
    const s0 = withLunch(snap([task('a', 'A', { estimateMin: 120, allowedDays: [3] }), task('b', 'B', { estimateMin: 120, allowedDays: [3] })]), 'C');
    const s: Snapshot = { ...s0, days: [{ date: WED, start: atTime(WED, '07:00'), pauses: [{ type: 'break', start: atTime(WED, '07:30'), end: atTime(WED, '08:15') }] }] };
    const plan = planDay(s, WED, atTime(WED, '08:20'));
    expect(plan.stops.some((x) => x.siteId === 'C' || x.lunch)).toBe(false);
    expect(breakEntry(plan)).toBeUndefined();
  });

  it('ilman lounaspaikkoja tauko toimii kuten ennen', () => {
    const plan = planDay(snap([task('a', 'A', { estimateMin: 120, allowedDays: [3] })]), WED, atTime(WED, '07:00'));
    expect(plan.stops.some((x) => x.lunch)).toBe(false);
    expect(breakEntry(plan)).toBeDefined();
  });
});

describe('käynnin muu aika suunnitelmassa', () => {
  it('kohteen muu aika lisätään käyntiin, mutta lyhyellä käynnillä korkeintaan työn verran', () => {
    const day = (date: string): { v: Snapshot['visits'][number]; l: TaskLog } => ({
      v: { id: `v${date}`, date, siteId: 'A', start: atTime(date, '08:00'), end: atTime(date, '09:30') },
      l: { ...done('iso', 'A', date, 60), visitId: `v${date}` },
    });
    // A:ssa 30 min muuta aikaa kahtena päivänä
    const rows = [day('2026-11-30'), day('2026-12-01')];
    const base = snap([task('iso', 'A', { estimateMin: 60, allowedDays: [3] }), task('pieni', 'A', { estimateMin: 10, allowedDays: [3], frequency: { type: 'weekly', times: 2 } })], rows.map((r) => r.l));
    const s: Snapshot = { ...base, visits: rows.map((r) => r.v) };
    const stopA = (x: Snapshot) => planDay(x, WED, atTime(WED, '07:00')).stops.find((st) => st.siteId === 'A')!;
    expect(stopA(s).overheadMin).toBe(30);
    // pelkkä pieni työ: muuta aikaa korkeintaan 10 min
    const small: Snapshot = { ...s, tasks: s.tasks.filter((t) => t.id === 'pieni') };
    expect(stopA(small).overheadMin).toBe(10);
  });
});

describe('siirretty työ takaisin, jos aikaa jää', () => {
  it('käyntikohteen pesula palaa suunnitelmaan, kun iso pakollinen käynti ei mahdu päivään', () => {
    const s = {
      ...snap(
        [
          weekly('porras', 'A', 3, [1, 3, 5], { estimateMin: 36 }),
          weekly('pesula', 'A', 1, [3], { allowedDays: [1, 3, 5] }),
          task('iso', 'B', { preferredDays: [3], allowedDays: [3, 4], estimateMin: 400 }),
        ],
        [],
        [{ date: WED, start: atTime(WED, '07:00'), pauses: [] }],
      ),
      visits: [{ id: 'v', date: WED, siteId: 'A', start: atTime(WED, '07:15') }],
    };
    const plan = planDay(s, WED, atTime(WED, '09:06'));
    expect(plan.stops.find((x) => x.siteId === 'A')?.items.map((i) => i.id).sort()).toEqual(['pesula', 'porras']);
    expect(plan.deferred.map((i) => i.id)).toEqual(['iso']);
    expect(plan.finishAt).toBeLessThanOrEqual(plan.dayEnd);
  });
});

describe('plus joustaa ylikuormassa', () => {
  const porras = () => weekly('porras', 'A', 3, [1, 3, 5], { estimateMin: 200 });
  const plus = () => task('plus', 'A', { frequency: { type: 'interval', days: 30 }, linkedTaskId: 'porras', soft: true, estimateMin: 60, allowedDays: [1, 3] });
  const kk = () => task('kk', 'A', { frequency: { type: 'monthly', everyMonths: 1 }, preferredDays: [3], estimateMin: 160 });

  it('plus siirtyy ennen kuukausityötä', () => {
    // 200 + 160 mahtuu (420 min), 200 + 160 + 60 ei
    const plan = planDay(snap([porras(), plus(), kk()]), WED, atTime(WED, '07:00'));
    const ids = plan.stops.flatMap((s) => s.items.map((i) => i.id));
    expect(ids).toContain('kk');
    expect(ids).not.toContain('plus');
    expect(plan.deferred.map((i) => i.id)).toContain('plus');
  });

  it('kun tilaa on, plus on suunnitelmassa pohjatyön kanssa', () => {
    const ids = planDay(snap([porras(), plus()]), WED, atTime(WED, '07:00')).stops.flatMap((s) => s.items.map((i) => i.id));
    expect(ids.sort()).toEqual(['plus', 'porras']);
  });
});

describe('Aamu-aula 2x/vk ma/ke/pe, sisältyy porrashuoneisiin', () => {
  const aula = () => weekly('aula', 'A', 2, [1, 3, 5], { coveredBy: 'porras' });
  const porras = (days: Weekday[] = [1]) => weekly('porras', 'A', 1, days, { estimateMin: 40 });

  it('maanantai tekemättä → ti rästi; ke tai pe saa jäädä väliin', () => {
    const ctx = buildContext(snap([aula()]));
    expect(taskStatus(aula(), TUE, ctx).overdue).toBe(1);
    expect(taskStatus(aula(), THU, ctx).overdue).toBe(1);
    // ma tehty, ke väliin → to ei rästiä (pe riittää)
    const ctx2 = buildContext(snap([aula()], [done('aula', 'A', MON)]));
    expect(taskStatus(aula(), THU, ctx2).overdue).toBe(0);
  });

  it('maanantailta jäänyt aula on tiistaina rästi', () => {
    expect(planned(snap([aula()]), TUE)).toEqual(['aula:overdue']);
  });

  it('ma tehdyt porrashuoneet sisältävät aulan: ti ei rästiä', () => {
    expect(taskStatus(aula(), TUE, buildContext(snap([aula(), porras([1])], [done('porras', 'A', MON)]))).overdue).toBe(0);
  });

  it('rästiaulat päivän alkuun, vaikka kiertojärjestys veisi muualle', () => {
    const tasks = [
      task('a', 'A', { estimateMin: 30, allowedDays: [2] }),
      task('b', 'B', { estimateMin: 30, allowedDays: [2] }),
      weekly('aulaC', 'C', 2, [1, 3, 5]),
    ];
    const plan = planDay(snap(tasks), TUE, atTime(TUE, '07:00'));
    expect(plan.stops.map((x) => x.siteId)).toEqual(['C', 'A', 'B']);
    expect(plan.stops[0].items.map((i) => `${i.id}:${i.reason}`)).toEqual(['aulaC:overdue']);
  });

  it('pyhämaanantai ei vähennä kertoja (ke ja pe riittävät)', () => {
    const ctx = buildContext(snap([aula()]));
    // 2025: ma 21.4. toinen pääsiäispäivä
    expect(taskStatus(aula(), '2025-04-22', ctx).required).toBe(2);
  });

  it('porrashuonepäivänä aulaa ei ehdoteta, jos sen ehtii ke ja pe', () => {
    const ids = planned(snap([aula(), porras([1])]), MON).map((x) => x.split(':')[0]);
    expect(ids).toEqual(['porras']);
  });

  it('kun porrashuoneet on jo tehty tänään, aulaa ei ehdoteta', () => {
    expect(planned(snap([aula(), porras([3])], [done('porras', 'A', MON)]), MON)).toEqual([]);
  });

  it('jos aula on pakko tehdä tänään, se ehdotetaan porrashuoneista huolimatta', () => {
    // ke: 0/2 tehty, jäljellä ke ja pe → molempina tarvitaan
    const ids = planned(snap([aula(), porras([3])]), WED).map((x) => x.split(':')[0]).sort();
    expect(ids).toEqual(['aula', 'porras']);
  });
});

describe('reitti kävelymatkan mukaan', () => {
  // Käynti alkaa A:sta. C on aivan vieressä (n. 70 m), B kauempana (n. 300 m), mutta kiertojärjestyksessä ennen C:tä.
  const sites: Snapshot['sites'] = [
    { id: 'B', name: 'Kohde B', order: 1, lat: 61.4983, lon: 23.7971 },
    { id: 'C', name: 'Kohde C', order: 2, lat: 61.4962, lon: 23.7971 },
    { id: 'A', name: 'Kohde A', order: 3, lat: 61.4956, lon: 23.7971 },
  ];
  const tasks = [
    task('a', 'A', { estimateMin: 30, allowedDays: [2] }),
    weekly('aulaB', 'B', 2, [1, 3, 5]),
    weekly('aulaC', 'C', 2, [1, 3, 5]),
  ];
  const visitAt = (s: Snapshot): Snapshot => ({ ...s, sites, visits: [{ id: 'v', date: TUE, siteId: 'A', start: atTime(TUE, '07:30') }] });

  it('saman painoarvon rästeistä lähin ensin', () => {
    const plan = planDay(visitAt(snap(tasks)), TUE, atTime(TUE, '07:40'));
    expect(plan.stops.map((x) => x.siteId)).toEqual(['A', 'C', 'B']);
  });

  it('opittu tiistain järjestys ei vie rästikierroksella kauemmas', () => {
    const s = visitAt(snap(tasks));
    // Aiempina tiistaina mentiin A → B → C
    const prevTuesdays = ['2026-12-01', '2026-11-24', '2026-11-17', '2026-11-10'].flatMap((d) =>
      ['A', 'B', 'C'].map((siteId, k) => ({ id: `${d}${siteId}`, date: d, siteId, start: atTime(d, '08:00') + k * 3_600_000, end: atTime(d, '08:50') + k * 3_600_000 })),
    );
    const plan = planDay({ ...s, visits: [...prevTuesdays, ...s.visits] }, TUE, atTime(TUE, '07:40'));
    expect(plan.learnedDays).toBeGreaterThan(0);
    expect(plan.stops.map((x) => x.siteId)).toEqual(['A', 'C', 'B']);
  });

  it('ilman sijainteja järjestys menee kuten ennen kiertojärjestyksessä', () => {
    const s = visitAt(snap(tasks));
    const noCoords = { ...s, sites: s.sites.map(({ lat: _lat, lon: _lon, ...x }) => x) };
    expect(planDay(noCoords, TUE, atTime(TUE, '07:40')).stops.map((x) => x.siteId)).toEqual(['A', 'B', 'C']);
  });
});

describe('Aamu: aula ja porraskierros eri päivinä, tiistai pesulapäivä', () => {
  const aula = () => weekly('aula', 'A', 2, [1, 3, 5], { coveredBy: 'porras', estimateMin: 15 });
  const porras = () => task('porras', 'A', { estimateMin: 60 });
  const pesula = () => task('pesula', 'A', { estimateMin: 20 });

  it('rästiaulan päivänä porraskierrosta ei oteta täytteeksi, pesula otetaan', () => {
    const ids = planned(snap([aula(), porras(), pesula()]), TUE);
    expect(ids).toContain('aula:overdue');
    expect(ids).toContain('pesula:today');
    expect(ids.some((x) => x.startsWith('porras'))).toBe(false);
  });

  it('ilman aulaa porraskierros on tavallinen täyte', () => {
    expect(planned(snap([porras(), pesula()]), TUE).sort()).toEqual(['pesula:fill', 'porras:fill']);
  });

  it('pakollinen porraskierros tehdään aulasta huolimatta', () => {
    expect(planned(snap([aula(), porras(), pesula()]), FRI)).toContain('porras:forced');
  });

  it('tiistaina Aamu-kohteen pesula on päivän päätyö, ei etuajassa', () => {
    const tasks = [aula(), porras(), pesula(), task('pesulaB', 'B'), task('muuB', 'B', { preferredDays: [2] })];
    const tue = planned(snap(tasks), TUE);
    expect(tue).toContain('pesula:today');
    // Muu kuin Aamu-kohde (ei aulaa, joka sisältyy kierrokseen): ennallaan
    expect(tue).toContain('pesulaB:fill');
    // Muina päivinä pesula on edelleen täytettä
    expect(planned(snap([aula(), porras(), pesula()], [done('aula', 'A', MON), done('aula', 'A', WED)]), THU)).toContain('pesula:fill');
  });

  it('tiistaina reitin pesulat ennen etuajassa-kuukausitöitä', () => {
    // Päivä on lähes täynnä: isot pesulat reitin Aamu-kohteissa ja kk-työ muualla
    const tasks = [
      weekly('aulaA', 'A', 2, [1, 3, 5], { coveredBy: 'porrasA' }),
      task('porrasA', 'A', { estimateMin: 60 }),
      task('pesulaA', 'A', { estimateMin: 170 }),
      weekly('aulaB', 'B', 2, [1, 3, 5], { coveredBy: 'porrasB' }),
      task('porrasB', 'B', { estimateMin: 60 }),
      task('pesulaB', 'B', { estimateMin: 170 }),
      task('kerho', 'C', { frequency: { type: 'monthly', everyMonths: 1 }, estimateMin: 30 }),
    ];
    // Maanantain aulat rästissä: A ja B ovat reitillä
    const ids = planned(snap(tasks), TUE);
    expect(ids).toEqual(expect.arrayContaining(['pesulaA:today', 'pesulaB:today']));
    expect(ids.some((x) => x.startsWith('kerho'))).toBe(false);
  });

  it('pesulan vuoksi ei lähdetä Aamu-kohteeseen, jossa ei muuten käydä', () => {
    const tasks = [
      weekly('aulaA', 'A', 2, [1, 3, 5], { coveredBy: 'porrasA' }),
      task('porrasA', 'A', { estimateMin: 60 }),
      task('pesulaA', 'A', { estimateMin: 20 }),
      weekly('aulaB', 'B', 2, [1, 3, 5], { coveredBy: 'porrasB' }),
      task('porrasB', 'B', { estimateMin: 60 }),
      task('pesulaB', 'B', { estimateMin: 20 }),
    ];
    // A:n aula on rästi (reitillä), B:n aula tehty maanantaina
    const ids = planned(snap(tasks, [done('aulaB', 'B', MON)]), TUE);
    expect(ids).toContain('pesulaA:today');
    expect(ids).not.toContain('pesulaB:today');
  });

  it('tiistaina pesula täytteeksi ennen porraskierrosta, muina päivinä ei', () => {
    // Molemmat eivät mahdu päivään: isompi pesula vs. lyhyempi kierros toisessa kohteessa
    const tasks = [
      weekly('aulaB', 'B', 2, [1, 3, 5], { coveredBy: 'porrasB' }),
      task('porrasB', 'B', { estimateMin: 200 }),
      task('pesulaC', 'C', { estimateMin: 300 }),
    ];
    const logs = [done('aulaB', 'B', MON)];
    expect(planned(snap(tasks, logs), TUE)).toEqual(['pesulaC:fill']);
    expect(planned(snap(tasks, logs), THU)).toContain('porrasB:fill');
  });
});

describe('saman osoitteen talot peräkkäin', () => {
  const withSites = (s: Snapshot, sites: Snapshot['sites']): Snapshot => ({ ...s, sites });
  const order = (p: ReturnType<typeof planDay>) => p.stops.map((x) => x.siteId);

  it('saman osoitteen kohteet tulevat peräkkäin, vaikka kiertojärjestys veisi ne erilleen', () => {
    const s = withSites(snap([task('a', 'A', { estimateMin: 30, allowedDays: [3] }), task('b', 'B', { estimateMin: 30, allowedDays: [3] }), task('c', 'C', { estimateMin: 30, allowedDays: [3] })]), [
      { id: 'A', name: 'Kohde A', order: 1, reportAs: 'AC' },
      { id: 'B', name: 'Kohde B', order: 2 },
      { id: 'C', name: 'Kohde C', order: 3, reportAs: 'AC' },
    ]);
    expect(order(planDay(s, WED, atTime(WED, '07:00')))).toEqual(['A', 'C', 'B']);
  });

  it('lounaspaikka siirtyy yhdessä saman osoitteen talon kanssa ja on sen jälkeen', () => {
    const s = withSites(snap([task('a', 'A', { estimateMin: 150, allowedDays: [3] }), task('b', 'B', { estimateMin: 150, allowedDays: [3] }), task('c', 'C', { estimateMin: 30, allowedDays: [3] })]), [
      { id: 'A', name: 'Kohde A', order: 1 },
      { id: 'B', name: 'Kohde B', order: 2, reportAs: 'BC' },
      { id: 'C', name: 'Kohde C', order: 3, reportAs: 'BC', lunchSpot: true },
    ]);
    const plan = planDay(s, WED, atTime(WED, '07:00'));
    const o = order(plan);
    expect(o.indexOf('C')).toBe(o.indexOf('B') + 1);
    expect(plan.stops.find((x) => x.siteId === 'C')?.lunch).toBe(true);
    // lounas C:ssä (saavuttaessa tai töiden jälkeen)
    const i = plan.timeline.findIndex((e) => e.kind === 'stop' && e.stop.siteId === 'C');
    const brk = [plan.timeline[i - 1], plan.timeline[i + 1]].find((e) => e?.kind === 'break');
    expect(brk?.kind === 'break' && brk.brk.siteName).toBe('Kohde C');
  });

  it('pelkkä lounaskäynti tulee saman osoitteen talon perään', () => {
    const s = withSites(snap([task('a', 'A', { estimateMin: 150, allowedDays: [3] }), task('b', 'B', { estimateMin: 150, allowedDays: [3] })]), [
      { id: 'A', name: 'Kohde A', order: 1 },
      { id: 'B', name: 'Kohde B', order: 2, reportAs: 'BC' },
      { id: 'C', name: 'Kohde C', order: 3, reportAs: 'BC', lunchSpot: true },
    ]);
    const o = order(planDay(s, WED, atTime(WED, '07:00')));
    expect(o.indexOf('C')).toBe(o.indexOf('B') + 1);
  });
});

describe('viikon viimeinen mahdollisuus (⚡ pikaversio)', () => {
  // Perjantaina tekemättä viikon työt, jotka eivät mahdu päivään
  const friday = (extra: Task[] = []) =>
    snap([
      weekly('saunaA', 'A', 1, [5], { allowedDays: [4, 5], estimateMin: 150 }),
      weekly('pesulaB', 'B', 1, [], { estimateMin: 150 }),
      weekly('aulaC', 'C', 1, [5], { estimateMin: 150 }),
      ...extra,
    ]);

  it('viikon viimeisen päivän työt eivät siirry, vaan lyhenevät pikaversioiksi', () => {
    const plan = planDay(friday(), FRI, atTime(FRI, '07:00'));
    expect(plan.deferred).toEqual([]);
    const items = plan.stops.flatMap((st) => st.items);
    expect(items.map((i) => i.id).sort()).toEqual(['aulaC', 'pesulaB', 'saunaA']);
    expect(plan.quickCount).toBe(3);
    for (const i of items) {
      expect(i.quickFromMin).toBe(150);
      expect(i.estimateMin).toBeGreaterThanOrEqual(QUICK_MIN);
      expect(i.estimateMin).toBeLessThan(150);
    }
    // Päivä mahtuu työaikaan
    expect(plan.finishAt).toBeLessThanOrEqual(plan.dayEnd + MIN);
  });

  it('siirrettävät (kk-työ, plus) siirtyvät ensin, eikä "Jos aikaa jää" -ehdotuksia näytetä', () => {
    const kk = task('kk', 'A', { frequency: { type: 'monthly', everyMonths: 1 }, preferredDays: [5], estimateMin: 60 });
    const fill = task('kk2', 'C', { frequency: { type: 'monthly', everyMonths: 1 }, estimateMin: 10 });
    const plan = planDay(friday([kk, fill]), FRI, atTime(FRI, '07:00'));
    expect(plan.deferred.map((i) => i.id)).toContain('kk');
    expect(plan.deferred.every((i) => i.status?.task.frequency.type === 'monthly')).toBe(true);
    expect(plan.suggestions).toEqual([]);
  });

  it('kun päivä mahtuu, pikaversioita ei tehdä', () => {
    const plan = planDay(snap([weekly('saunaA', 'A', 1, [5], { allowedDays: [4, 5], estimateMin: 60 })]), FRI, atTime(FRI, '07:00'));
    expect(plan.quickCount).toBe(0);
    expect(plan.stops.flatMap((st) => st.items).every((i) => i.quickFromMin === undefined)).toBe(true);
  });

  it('kk-työ kuun viimeisenä työpäivänä on viimeinen mahdollisuus', () => {
    const LAST = '2026-12-31';
    const s = snap([
      task('kk', 'A', { frequency: { type: 'monthly', everyMonths: 1 }, estimateMin: 300 }),
      task('kk2', 'B', { frequency: { type: 'monthly', everyMonths: 1 }, estimateMin: 300 }),
    ]);
    const plan = planDay(s, LAST, atTime(LAST, '07:00'));
    expect(plan.deferred).toEqual([]);
    expect(plan.quickCount).toBe(2);
  });
});

describe('lukitut päivät (esim. Sorvarinkatu ti ja to)', () => {
  it('lukitun päivän työ ei siirry, vaan joustava työ siirtyy sen tieltä', () => {
    const tasks = [
      // Kohde C vain ti ja to, kahdesti viikossa: tiistain kertaa ei voi tehdä myöhemmin
      weekly('ins', 'C', 2, [2, 4], { allowedDays: [2, 4], estimateMin: 50 }),
      // A:ssa maanantain rästiaula (reitillä ensin) ja tavallinen tiistaityö: molemmat ehtii myöhemminkin
      weekly('aula', 'A', 2, [1, 3, 5], { estimateMin: 40 }),
      weekly('pes', 'A', 1, [2], { estimateMin: 20 }),
    ];
    const day: WorkDay = { date: TUE, start: atTime(TUE, '07:00'), pauses: [{ type: 'break', start: atTime(TUE, '11:00'), end: atTime(TUE, '11:30') }] };
    const plan = planDay(snap(tasks, [], [day]), TUE, atTime(TUE, '13:30'));
    expect(plan.stops.flatMap((x) => x.items).map((i) => i.id)).toContain('ins');
    expect(plan.deferred.map((i) => i.id)).toContain('pes');
    expect(plan.quickCount).toBe(0);
  });
});

describe('käynnillä oleva kohde ylikuormassa', () => {
  // Maanantai-iltapäivä: ollaan kohteessa A, jossa aula (ma/ke/pe) ja 1x/vk pesula. Muissa kohteissa
  // aulat; iso tuleva työ tekee viikosta tiukan, joten 1x/vk-työt kelpaavat täytteeksi.
  const s = (): Snapshot => {
    const base = snap([
      weekly('aulaA', 'A', 2, [1, 3, 5], { estimateMin: 15 }),
      task('pesulaA', 'A', { estimateMin: 5 }),
      task('iso', 'C', { preferredDays: [4], estimateMin: 1500 }),
      ...['B1', 'B2', 'B3', 'B4', 'B5'].map((id) => weekly(id, id, 2, [1, 3, 5], { estimateMin: 15 })),
    ]);
    return {
      ...base,
      sites: [...base.sites, ...['B1', 'B2', 'B3', 'B4', 'B5'].map((id, i) => ({ id, name: id, order: 10 + i }))],
      visits: [{ id: 'v', date: MON, siteId: 'A', start: atTime(MON, '12:40') }],
      // 45 min taukoa lyhyinä paloina (ei vielä lounasta), joten 15 min on yhä varattuna
      days: [{ date: MON, start: atTime(MON, '07:00'), pauses: ['09:00', '10:00', '11:00'].map((t) => ({ type: 'break' as const, start: atTime(MON, t), end: atTime(MON, t) + 15 * MIN })) }],
    };
  };

  it('nykyisen kohteen aula ei siirry, ja etuajassa-pesula ei vie siirretyn työn tilaa', () => {
    const plan = planDay(s(), MON, atTime(MON, '12:52'));
    const here = plan.stops.find((x) => x.siteId === 'A')?.items.map((i) => `${i.id}:${i.reason}`);
    expect(here).toEqual(['aulaA:today']);
    expect(plan.deferred.map((i) => i.id)).not.toContain('aulaA');
    expect(plan.deferred.length).toBeGreaterThan(0);
  });
});

describe('auloja ei peräkkäisinä päivinä, reitin varrella oleva ensin', () => {
  // Keskiviikkoiltapäivä Kisällinkatu 9:ssä, seuraavaksi Nuppikuja. Kisällinkatu 3 B on matkalla,
  // Valssikatu 7 C-D toiseen suuntaan.
  const sites: Snapshot['sites'] = [
    { id: 'TAMP', name: 'Nuppikuja 1', order: 2, lat: 61.499643, lon: 23.796506 },
    { id: 'TK3', name: 'Kisällinkatu 3 B', order: 3, lat: 61.498309, lon: 23.797347 },
    { id: 'T7CD', name: 'Valssikatu 7 C-D', order: 7, lat: 61.496033, lon: 23.803688 },
    { id: 'T9', name: 'Kisällinkatu 9', order: 8, lat: 61.497371, lon: 23.800722 },
  ];
  const aamuAula = (site: string) => weekly(`aula${site}`, site, 2, [1, 3, 5], { coveredBy: `porras${site}`, estimateMin: 10 });
  const aamuPorras = (site: string) => task(`porras${site}`, site, { estimateMin: 40 });
  const tasks = [
    weekly('aulaTAMP', 'TAMP', 3, [1, 3, 5], { estimateMin: 17 }),
    weekly('porrasTAMP', 'TAMP', 2, [1, 3], { estimateMin: 53 }),
    aamuAula('TK3'),
    aamuPorras('TK3'),
    aamuAula('T7CD'),
    aamuPorras('T7CD'),
  ];
  const s = (logs: TaskLog[]): Snapshot => ({
    ...snap(tasks, [done('aulaTAMP', 'TAMP', MON), done('porrasTAMP', 'TAMP', MON), done('porrasTK3', 'TK3', '2026-12-03'), ...logs]),
    sites,
    visits: [{ id: 'v', date: WED, siteId: 'T9', start: atTime(WED, '12:53') }],
    days: [{ date: WED, start: atTime(WED, '07:06'), pauses: [{ type: 'break', start: atTime(WED, '11:00'), end: atTime(WED, '11:45') }] }],
  });
  const ids = (p: ReturnType<typeof planDay>) => p.stops.flatMap((x) => x.items).map((i) => i.id);

  it('tiistaina (rästinä) tehtyä aulaa ei ehdoteta keskiviikkona, vaan perjantaina', () => {
    const logs = [done('aulaTK3', 'TK3', MON), done('aulaT7CD', 'T7CD', TUE)];
    const plan = planDay(s(logs), WED, atTime(WED, '13:00'));
    expect(ids(plan)).not.toContain('aulaT7CD');
    expect(plan.deferred.map((i) => i.id)).not.toContain('aulaT7CD');
    expect(ids(plan)).toContain('aulaTK3');
    expect(plan.stops.map((x) => x.siteId)).toEqual(['TK3', 'TAMP']);
    // Perjantaina se on tarpeen
    const fri = planDay({ ...s(logs), visits: [], days: [] }, FRI, atTime(FRI, '07:00'));
    expect(fri.stops.flatMap((x) => x.items).find((i) => i.id === 'aulaT7CD')?.reason).toBe('forced');
  });

  it('eilen tehty porraskierros sisältää aulan: aulaa ei ehdoteta tänään', () => {
    const logs = [done('aulaTK3', 'TK3', MON), done('aulaT7CD', 'T7CD', MON), done('porrasT7CD', 'T7CD', TUE)];
    expect(ids(planDay(s(logs), WED, atTime(WED, '13:00')))).not.toContain('aulaT7CD');
  });

  it('ylikuormassa siirtyy sivussa reitiltä oleva aula, ei matkan varrella olevaa', () => {
    const logs = [done('aulaTK3', 'TK3', MON), done('aulaT7CD', 'T7CD', MON)];
    // Aikaa jää vain toiselle aulalle
    const plan = planDay(s(logs), WED, atTime(WED, '13:30'));
    expect(ids(plan)).toContain('aulaTK3');
    expect(ids(plan)).not.toContain('aulaT7CD');
    expect(plan.deferred.map((i) => i.id)).toContain('aulaT7CD');
  });
});
