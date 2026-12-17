import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import * as A from '../db/actions';
import { type UsageData, loadUsage, track, usageSummary, usageText } from '../db/usage';
import { saveSettings } from '../db/db';
import { replaceSitesWithSeed } from '../db/seed';
import type { DayStatus, Settings } from '../db/schema';
import { addDays, formatDateFi, parseISODate, toISODate, weekday } from '../lib/dates';
import { finnishHolidays } from '../lib/holidays';
import { type Theme, getTheme, setTheme } from '../lib/theme';
import type { Snapshot } from '../scheduler/context';
import { LUNCH_DONE_MIN, pauseBudget } from '../scheduler/planDay';

/** Alasivut: pitkät osiot ovat omilla sivuillaan, pääsivulla vain linkit. */
const SUBPAGES = {
  tyoaika: 'Työaika',
  vapaapaivat: 'Vapaapäivät',
  lisatyot: 'Lisätyöt',
  kayttotilasto: 'Käyttötilasto',
} as const;
type Subpage = keyof typeof SUBPAGES;

/** Alasivu luetaan osoitteesta (#settings/vapaapaivat), jotta puhelimen takaisin-ele toimii. */
function subpageFromHash(): Subpage | null {
  const [tab, sub] = location.hash.slice(1).split('/');
  return tab === 'settings' && sub && sub in SUBPAGES ? (sub as Subpage) : null;
}

export function SettingsView({ snap }: { snap: Snapshot }) {
  const [sub, setSub] = useState<Subpage | null>(subpageFromHash);

  useEffect(() => {
    const onPop = () => setSub(subpageFromHash());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [sub]);

  const open = (s: Subpage) => {
    history.pushState({ settingsSub: s }, '', `#settings/${s}`);
    setSub(s);
  };
  const back = () => {
    // Jos alasivu avattiin tästä, palataan historiassa; muuten (esim. sivun uudelleenlataus) vain vaihdetaan osoite
    if (history.state?.settingsSub) history.back();
    else {
      history.replaceState(null, '', '#settings');
      setSub(null);
    }
  };

  if (sub) {
    return (
      <>
        <button className="btn ghost sm back-btn" onClick={back}>
          ‹ Asetukset
        </button>
        <h1>{SUBPAGES[sub]}</h1>
        {sub === 'tyoaika' ? (
          <>
            <WorkHours settings={snap.settings} pause={pauseBudget(snap, toISODate(new Date()))} />
            <WorkTimeLink settings={snap.settings} />
          </>
        ) : sub === 'vapaapaivat' ? (
          <DaysOff snap={snap} />
        ) : sub === 'lisatyot' ? (
          <Extras snap={snap} />
        ) : (
          <Usage />
        )}
      </>
    );
  }

  const today = toISODate(new Date());
  const daysOff = snap.days.filter((d) => d.status && d.date >= today).length;
  const extras = snap.extras.filter((e) => !e.done).length;
  const hint: Record<Subpage, string> = {
    tyoaika: `${snap.settings.workStart}–${snap.settings.workEnd}`,
    vapaapaivat: daysOff ? `${daysOff} tulossa` : '',
    lisatyot: extras ? `${extras} tekemättä` : '',
    kayttotilasto: '30 pv',
  };

  return (
    <>
      <h1>Asetukset</h1>
      <Appearance />
      <h2>Työ ja tiedot</h2>
      <div className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
        {(Object.keys(SUBPAGES) as Subpage[]).map((s) => (
          <button key={s} className="linkrow" onClick={() => open(s)}>
            <span className="grow">{SUBPAGES[s]}</span>
            {hint[s] && <span className="muted small">{hint[s]}</span>}
            <span className="muted" aria-hidden>
              ›
            </span>
          </button>
        ))}
      </div>
      <Backup />
      <Storage />
      <p className="muted small">Versio {new Date(__BUILD_TIME__).toLocaleString('fi-FI', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}</p>
    </>
  );
}

const THEMES: { id: Theme; label: string }[] = [
  { id: 'auto', label: 'Automaattinen' },
  { id: 'light', label: 'Vaalea' },
  { id: 'dark', label: 'Tumma' },
];

function Appearance() {
  const [theme, setThemeState] = useState<Theme>(getTheme);
  return (
    <>
      <h2>Ulkoasu</h2>
      <div className="card">
        <div className="chips">
          {THEMES.map((t) => (
            <button
              key={t.id}
              className={`chip ${theme === t.id ? 'on' : ''}`}
              onClick={() => {
                setTheme(t.id);
                setThemeState(t.id);
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <p className="muted small" style={{ marginBottom: 0 }}>
          Automaattinen seuraa puhelimen tummaa tilaa.
        </p>
      </div>
    </>
  );
}

function WorkHours({ settings, pause }: { settings: Settings; pause: { min: number; learned?: number; days: number } }) {
  const [s, setS] = useState(settings);
  useEffect(() => setS(settings), [settings]);
  const dirty = JSON.stringify(s) !== JSON.stringify(settings);
  const num = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, [k]: Number(e.target.value) });
  return (
    <>
      <div className="card">
        <div className="row">
          <div className="grow">
            <label>Alkaa</label>
            <input type="time" value={s.workStart} onChange={(e) => setS({ ...s, workStart: e.target.value })} />
          </div>
          <div className="grow">
            <label>Päättyy</label>
            <input type="time" value={s.workEnd} onChange={(e) => setS({ ...s, workEnd: e.target.value })} />
          </div>
        </div>
        <p className="muted small">Päivän pituus lasketaan siitä, kun painat "Aloita työpäivä". Poissaolot pidentävät päivää.</p>
        <div className="row">
          <div className="grow">
            <label>Tauot yhteensä (min)</label>
            <input type="number" inputMode="numeric" value={s.pauseMin} onChange={num('pauseMin')} />
          </div>
        </div>
        <p className="muted small">
          Lounas ja kahvitauot yhdessä. Sisältyy työpäivän pituuteen; voit pitää sen yhdellä kertaa tai osissa. Kun olet pitänyt vähintään {LUNCH_DONE_MIN} min tauon, lounas on syöty eikä loppua enää suunnitella.
          {pause.learned !== undefined &&
            ` Toteutunut tauko on ollut tavallisesti ${pause.learned} min (${pause.days} viim. päivää); suunnitelma varaa ${pause.min} min.`}
        </p>
        <div className="row">
          <div className="grow">
            <label>Tavoitekuorma min %</label>
            <input type="number" inputMode="numeric" value={Math.round(s.targetLoadMin * 100)} onChange={(e) => setS({ ...s, targetLoadMin: Number(e.target.value) / 100 })} />
          </div>
          <div className="grow">
            <label>max %</label>
            <input type="number" inputMode="numeric" value={Math.round(s.targetLoadMax * 100)} onChange={(e) => setS({ ...s, targetLoadMax: Number(e.target.value) / 100 })} />
          </div>
          <div className="grow">
            <label>Oletussiirtymä</label>
            <input type="number" inputMode="numeric" value={s.defaultTravelMin} onChange={num('defaultTravelMin')} />
          </div>
        </div>
        <p className="muted small">
          Tavoitekuorma: kuinka täyteen päivä suunnitellaan. Alle minimin sovellus ehdottaa töitä etuajassa, yli maksimin se siirtää joustavia
          töitä myöhemmäksi.
        </p>
        {dirty && (
          <button className="btn primary" onClick={() => saveSettings(s)}>
            Tallenna
          </button>
        )}
      </div>
    </>
  );
}

function WorkTimeLink({ settings }: { settings: Settings }) {
  const [url, setUrl] = useState(settings.workTimeUrl);
  useEffect(() => setUrl(settings.workTimeUrl), [settings.workTimeUrl]);
  return (
    <>
      <h2>Virallinen työajan kirjaus</h2>
      <div className="card">
        <p className="muted small" style={{ marginTop: 0 }}>
          Avautuu, kun aloitat tai lopetat päivän ja kun merkitset itsesi poissaolevaksi tai palaat. Tyhjä = ei käytössä.
        </p>
        <input type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
        {url !== settings.workTimeUrl && (
          <button className="btn primary" style={{ marginTop: 10 }} onClick={() => saveSettings({ ...settings, workTimeUrl: url.trim() })}>
            Tallenna
          </button>
        )}
      </div>
    </>
  );
}

const STATUS_LABEL: Record<DayStatus, string> = { vacation: 'Loma', sick: 'Sairas', holiday: 'Vapaa', normal: 'Työpäivä' };

function DaysOff({ snap }: { snap: Snapshot }) {
  const today = toISODate(new Date());
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [status, setStatus] = useState<DayStatus>('vacation');

  const marked = snap.days.filter((d) => d.status && d.date >= addDays(today, -14)).sort((a, b) => a.date.localeCompare(b.date));
  const year = Number(today.slice(0, 4));
  const holidays = [...finnishHolidays(year), ...finnishHolidays(year + 1)]
    .filter(([d]) => d >= today && weekday(d) <= 5)
    .slice(0, 5);

  const apply = async () => {
    for (let d = from; d <= to; d = addDays(d, 1)) {
      if (weekday(d) <= 5) await A.setDayStatus(d, status);
    }
  };

  return (
    <>
      <div className="card">
        <p className="muted small" style={{ marginTop: 0 }}>
          Loma- ja sairaspäivien tavalliset työt eivät kasaannu rästiksi (tuuraaja hoitaa).
        </p>
        <div className="row">
          <div className="grow">
            <label>Alkaen</label>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="grow">
            <label>Päättyen</label>
            <input type="date" value={to < from ? from : to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
        <div className="chips" style={{ margin: '10px 0' }}>
          {(['vacation', 'sick'] as DayStatus[]).map((s) => (
            <button key={s} className={`chip ${status === s ? 'on' : ''}`} onClick={() => setStatus(s)}>
              {STATUS_LABEL[s]}
            </button>
          ))}
        </div>
        <button className="btn primary" onClick={apply}>
          Merkitse
        </button>

        {marked.length > 0 && (
          <>
            <h3 style={{ marginTop: 16 }}>Merkityt päivät</h3>
            {marked.map((d) => (
              <div key={d.date} className="spread" style={{ padding: '4px 0' }}>
                <span>
                  {formatDateFi(d.date)} – {STATUS_LABEL[d.status!]}
                </span>
                <button className="btn ghost sm" onClick={() => A.setDayStatus(d.date, undefined)}>
                  Poista
                </button>
              </div>
            ))}
          </>
        )}
        <h3 style={{ marginTop: 16 }}>Tulevat arkipyhät</h3>
        {holidays.map(([d, name]) => (
          <div key={d} className="small" style={{ padding: '2px 0' }}>
            {formatDateFi(d)} – {name}
          </div>
        ))}
      </div>
    </>
  );
}

function Extras({ snap }: { snap: Snapshot }) {
  const today = toISODate(new Date());
  const [name, setName] = useState('');
  const [siteId, setSiteId] = useState('');
  const [date, setDate] = useState(today);
  const [estimate, setEstimate] = useState(30);
  const pending = snap.extras.filter((e) => !e.done).sort((a, b) => a.date.localeCompare(b.date));
  return (
    <>
      <div className="card">
        <p className="muted small" style={{ marginTop: 0 }}>
          Kertaluonteinen työ, esim. erikoissiivous tai tuuraus. Siirtyy eteenpäin, kunnes se on tehty.
        </p>
        <label>Mitä</label>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="esim. Muuttosiivous rappu B" />
        <label>Kohde</label>
        <select value={siteId} onChange={(e) => setSiteId(e.target.value)}>
          <option value="">– muu paikka –</option>
          {snap.sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <div className="row">
          <div className="grow">
            <label>Päivä</label>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="grow">
            <label>Arvio (min)</label>
            <input type="number" inputMode="numeric" value={estimate} onChange={(e) => setEstimate(Number(e.target.value) || 1)} />
          </div>
        </div>
        <button
          className="btn primary"
          style={{ marginTop: 10 }}
          disabled={!name.trim()}
          onClick={async () => {
            await A.addExtra({ name: name.trim(), siteId: siteId || undefined, date, estimateMin: estimate });
            track('extra.add');
            setName('');
          }}
        >
          Lisää
        </button>
        {pending.map((e) => (
          <div key={e.id} className="spread" style={{ padding: '6px 0', borderTop: '1px solid var(--line)', marginTop: 8 }}>
            <span>
              {formatDateFi(e.date)} – {e.name}
              {e.siteId && <span className="muted small"> · {snap.sites.find((s) => s.id === e.siteId)?.name}</span>}
            </span>
            <button className="btn ghost sm" onClick={() => A.deleteExtra(e.id)}>
              Poista
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

/** Käyttötilasto: mitä toimintoja käytetään (vain tässä puhelimessa). */
function Usage() {
  const [data, setData] = useState<UsageData | undefined>();
  const [msg, setMsg] = useState('');
  useEffect(() => {
    const sub = liveQuery(loadUsage).subscribe({ next: setData, error: () => undefined });
    return () => sub.unsubscribe();
  }, []);
  const today = toISODate(new Date());
  const rows = usageSummary(data, today);
  const groups = [...new Set(rows.map((r) => r.group))];
  const ago = (d?: string) => {
    if (!d) return 'ei koskaan';
    const days = Math.round((parseISODate(today).getTime() - parseISODate(d).getTime()) / 86_400_000);
    return days === 0 ? 'tänään' : days === 1 ? 'eilen' : formatDateFi(d);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(usageText(await loadUsage(), today));
      setMsg('Kopioitu – liitä se keskusteluun.');
    } catch {
      setMsg('Kopiointi ei onnistunut.');
    }
  };
  return (
    <>
      <div className="card">
        <p className="muted small" style={{ marginTop: 0 }}>
          Montako kertaa toimintoja on käytetty viimeisen 30 päivän aikana. Laskuri on vain tässä puhelimessa.
          {data && <> Seuranta alkoi {formatDateFi(data.since)}</>}
        </p>
        {groups.map((g) => (
          <div key={g} className="usage-group">
            <div className="usage-head">{g}</div>
            {rows
              .filter((r) => r.group === g)
              .map((r) => (
                <div key={r.event} className={`usage-row ${r.recent ? '' : 'unused'}`}>
                  <span className="grow">{r.label}</span>
                  <span className="usage-last">{ago(r.lastDate)}</span>
                  <b className="usage-n">{r.recent}</b>
                </div>
              ))}
          </div>
        ))}
        <button className="btn" style={{ width: '100%', marginTop: 12 }} onClick={copy}>
          📋 Kopioi tilasto
        </button>
        {msg && <p className="small">{msg}</p>}
      </div>
    </>
  );
}

function Backup() {
  const [msg, setMsg] = useState('');
  const download = async () => {
    const json = await A.exportBackup();
    const blob = new Blob([json], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `siivoushommat-${toISODate(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    localStorage.setItem('lastBackup', new Date().toISOString());
    setMsg('Varmuuskopio ladattu.');
    track('backup.export');
  };
  const upload = async (file: File) => {
    if (!confirm('Palautetaanko varmuuskopio? Nykyiset tiedot korvataan.')) return;
    try {
      await A.importBackup(await file.text());
      setMsg('Varmuuskopio palautettu.');
    } catch (e) {
      setMsg(`Virhe: ${(e as Error).message}`);
    }
  };
  const last = localStorage.getItem('lastBackup');
  return (
    <>
      <h2>Varmuuskopio</h2>
      <div className="card">
        <p className="muted small" style={{ marginTop: 0 }}>
          Tiedot ovat vain tässä puhelimessa. Ota välillä varmuuskopio (esim. Google Driveen).
          {last && <> Viimeksi: {new Date(last).toLocaleDateString('fi-FI')}.</>}
        </p>
        <div className="btn-row">
          <button className="btn primary" onClick={download}>
            Lataa varmuuskopio
          </button>
          <label className="btn" style={{ margin: 0, display: 'grid', placeItems: 'center', color: 'var(--brand-text)' }}>
            Palauta
            <input type="file" accept="application/json,.json" style={{ display: 'none' }} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          </label>
        </div>
        {msg && <p className="small">{msg}</p>}
      </div>
    </>
  );
}

function Storage() {
  const [persisted, setPersisted] = useState<boolean | null>(null);
  useEffect(() => {
    navigator.storage?.persisted?.().then(setPersisted).catch(() => setPersisted(null));
  }, []);
  return (
    <>
      <h2>Lisää</h2>
      <div className="card small">
        <p style={{ marginTop: 0 }}>
          Pysyvä tallennus:{' '}
          {persisted === null ? 'tuntematon' : persisted ? <span className="ahead">käytössä</span> : <span className="tight">ei käytössä – asenna sovellus kotinäytölle</span>}
        </p>
        <button
          className="btn danger sm"
          onClick={async () => {
            if (!confirm('Korvataanko kaikki kohteet ja työt sovelluksen mukana tulevalla kohdelistalla? Kirjaukset säilyvät, mutta niiden yhteys vanhoihin töihin katkeaa.')) return;
            await replaceSitesWithSeed();
          }}
        >
          Palauta kohdelista oletukseksi
        </button>
      </div>
    </>
  );
}
