import { INS_PORRAS_NOTE, LUNCH_SITE_NAMES, MKP_AULA_NOTE, OLD_PORRAS_NOTE, PORRAS_NOTE, PYYKINPESU, REPORT_ADDRESSES, SITE_COORDS } from '../data/seed';
import { toISODate } from '../lib/dates';
import { db } from './db';
import { buildSeed } from './seed';
import type { Task } from './schema';

const sameDays = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Kerran ajettavat tietomuunnokset puhelimessa jo oleville tiedoille. */
export async function migrate(): Promise<void> {
  const version = ((await db.kv.get('migration'))?.value as number | undefined) ?? 0;

  if (version < 1) {
    // Plussat: kalenterikuukausi → 30 pv liukuva lisätäppä pohjatyön yhteydessä
    const tasks = await db.tasks.toArray();
    const byId = new Map(tasks.map((t) => [t.id, t]));
    for (const t of tasks) {
      if (!(t.soft && t.linkedTaskId && t.frequency.type === 'monthly' && t.frequency.everyMonths === 1)) continue;
      const update: Partial<Task> = { frequency: { type: 'interval', days: 30 } };
      if (t.notes) update.notes = t.notes.replace(/\s*Kellota koko .*$/, '');
      const base = byId.get(t.linkedTaskId);
      if (base?.frequency.type === 'weekly' && base.frequency.times === 1 && sameDays(t.allowedDays, [1, 3])) {
        update.allowedDays = [1, 2, 3, 4];
      }
      await db.tasks.update(t.id, update);
    }
    await db.kv.put({ key: 'migration', value: 1 });
  }

  if (version < 2) {
    // Aamu-saunat: torstaisin, rästinä perjantaina (vain jos päiviä ei ole itse muutettu)
    const tasks = await db.tasks.toArray();
    for (const t of tasks) {
      const untouched = t.preferredDays.length === 0 && t.allowedDays.length === 5;
      if (!untouched) continue;
      if (t.name === 'Sauna' && t.frequency.type === 'weekly' && t.frequency.times === 1) {
        await db.tasks.update(t.id, { preferredDays: [4], allowedDays: [4, 5] });
      } else if (t.name === 'Sauna (plus)' && t.frequency.type === 'interval') {
        await db.tasks.update(t.id, { allowedDays: [4, 5] });
      }
    }
    await db.kv.put({ key: 'migration', value: 2 });
  }

  if (version < 3) {
    // Sorvarinkatu 66: käytävät joka toinen viikko, mattojen imurointi muistiinpanoon
    const site = await db.sites.filter((s) => s.name === 'Sorvarinkatu 66').first();
    if (site) {
      const tasks = await db.tasks.where('siteId').equals(site.id).toArray();
      for (const t of tasks) {
        if (t.name === 'Käytävät ja varastot' && t.frequency.type === 'weekly' && t.frequency.times === 1 && !t.frequency.everyWeeks) {
          // Rytmi jatkuu viimeisimmästä tekokerrasta (tai tästä viikosta)
          const last = (await db.logs.where('taskId').equals(t.id).toArray()).filter((l) => l.done).sort((a, b) => b.date.localeCompare(a.date))[0];
          await db.tasks.update(t.id, { frequency: { type: 'weekly', times: 1, everyWeeks: 2, anchorDate: last?.date ?? toISODate(new Date()) } });
        } else if (t.name === 'Porrashuoneet ylhäältä alas' && t.notes === 'Ylhäältä alas + aulat.') {
          await db.tasks.update(t.id, { notes: INS_PORRAS_NOTE });
        }
      }
    }
    await db.kv.put({ key: 'migration', value: 3 });
  }

  if (version < 4) {
    // Kaakelipolku ja Nuppikuja: käynnit vain ma/ke/pe; Kaakelipolun pesula keskiviikkona
    const ALL = [1, 2, 3, 4, 5];
    for (const name of ['Kaakelipolku 1', 'Nuppikuja 1']) {
      const site = await db.sites.filter((s) => s.name === name).first();
      if (!site) continue;
      if (site.notes && !site.notes.includes('ma, ke ja pe')) await db.sites.update(site.id, { notes: `${site.notes}. Käynnit ma, ke ja pe.` });
      for (const t of await db.tasks.where('siteId').equals(site.id).toArray()) {
        const update: Partial<Task> = {};
        if (sameDays(t.allowedDays, ALL)) update.allowedDays = [1, 3, 5];
        if (name === 'Kaakelipolku 1' && t.name === 'Pesulan siivous' && t.preferredDays.length === 0) update.preferredDays = [3];
        if (Object.keys(update).length) await db.tasks.update(t.id, update);
      }
    }
    // Lastupolku 4: perjantain pyykinpesu
    const mikro = await db.sites.filter((s) => s.name === 'Lastupolku 4').first();
    if (mikro) {
      const tasks = await db.tasks.where('siteId').equals(mikro.id).toArray();
      if (!tasks.some((t) => t.name === PYYKINPESU.name)) {
        const [task] = buildSeed([{ name: mikro.name, tasks: [PYYKINPESU] }]).tasks;
        await db.tasks.add({ ...task, siteId: mikro.id, order: Math.max(0, ...tasks.map((t) => t.order)) + 1 });
      }
    }
    await db.kv.put({ key: 'migration', value: 4 });
  }

  if (version < 5) {
    // Lounaspaikat (mikro kerhohuoneessa)
    const sites = await db.sites.toArray();
    if (!sites.some((s) => s.lunchSpot)) {
      for (const s of sites) if (LUNCH_SITE_NAMES.includes(s.name)) await db.sites.update(s.id, { lunchSpot: true });
    }
    await db.kv.put({ key: 'migration', value: 5 });
  }

  if (version < 6) {
    // Aamu-kohteiden kuukausityö-ilmoitukset osoitteittain
    const sites = await db.sites.toArray();
    if (!sites.some((s) => s.reportAs)) {
      for (const s of sites) if (REPORT_ADDRESSES[s.name]) await db.sites.update(s.id, { reportAs: REPORT_ADDRESSES[s.name] });
    }
    await db.kv.put({ key: 'migration', value: 6 });
  }

  if (version < 7) {
    // Aamu-aulat 2x/vk itsenäisenä työnä; porrashuoneiden kierroksen päivänä aulaa ei ehdoteta
    for (const name of Object.keys(REPORT_ADDRESSES)) {
      const site = await db.sites.filter((s) => s.name === name).first();
      if (!site) continue;
      const tasks = await db.tasks.where('siteId').equals(site.id).toArray();
      const porras = tasks.find((t) => t.name === 'Porrashuoneet ylhäältä alas');
      const aula = tasks.find((t) => t.name === 'Aula' && t.frequency.type === 'weekly' && t.frequency.times === 3);
      if (aula) await db.tasks.update(aula.id, { frequency: { type: 'weekly', times: 2 }, coveredBy: porras?.id });
    }
    await db.kv.put({ key: 'migration', value: 7 });
  }

  if (version < 8) {
    // Pyykinpesu perjantaiaamuisin klo 7–9: perjantai alkaa Lastupolulta. Käyttäjän oma aikaikkuna säilyy.
    const site = await db.sites.filter((s) => s.name === 'Lastupolku 4').first();
    if (site) {
      const pesu = (await db.tasks.where('siteId').equals(site.id).toArray()).find((t) => t.name === 'Pyykinpesu');
      if (pesu && !pesu.timeWindow) await db.tasks.update(pesu.id, { timeWindow: { start: '07:00', end: '09:00' } });
    }
    await db.kv.put({ key: 'migration', value: 8 });
  }

  if (version < 9) {
    // Kaakelipolku ja Nuppikuja: porrashuoneet ylhäältä alas 2x/vk (ma, ke), perjantaina aulojen tarkastus.
    // Vain käyttäjän muuttamattomat arvot vaihdetaan.
    for (const name of ['Kaakelipolku 1', 'Nuppikuja 1']) {
      const site = await db.sites.filter((s) => s.name === name).first();
      if (!site) continue;
      for (const t of await db.tasks.where('siteId').equals(site.id).toArray()) {
        const f = t.frequency;
        if (t.name === 'Porrashuoneet ylhäältä alas' && f.type === 'weekly' && f.times === 3 && !f.everyWeeks) {
          const update: Partial<Task> = { frequency: { ...f, times: 2 } };
          if (sameDays(t.preferredDays, [1, 3, 5])) update.preferredDays = [1, 3];
          if (t.notes === OLD_PORRAS_NOTE) update.notes = PORRAS_NOTE;
          await db.tasks.update(t.id, update);
        } else if (t.name === 'Aula' && t.notes === 'Mattojen imurointi') {
          await db.tasks.update(t.id, { notes: MKP_AULA_NOTE });
        }
      }
    }
    await db.kv.put({ key: 'migration', value: 9 });
  }

  if (version < 10) {
    // Kohteiden sijainnit karttaa varten; itse asetettua sijaintia ei muuteta
    for (const s of await db.sites.toArray()) {
      const coords = SITE_COORDS[s.name];
      if (coords && s.lat === undefined && s.lon === undefined) await db.sites.update(s.id, { lat: coords[0], lon: coords[1] });
    }
    await db.kv.put({ key: 'migration', value: 10 });
  }
}
