import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import { db } from '../db/db';
import { normalizeSettings, type Settings } from '../db/schema';
import type { Snapshot } from '../scheduler/context';
import type { OrdersData } from '../scheduler/orders';

async function loadSnapshot(): Promise<Snapshot> {
  const [sites, tasks, logs, visits, days, extras, settingsRow, reportsRow, ordersRow] = await Promise.all([
    db.sites.orderBy('order').toArray(),
    db.tasks.toArray(),
    db.logs.toArray(),
    db.visits.toArray(),
    db.days.toArray(),
    db.extras.toArray(),
    db.kv.get('settings'),
    db.kv.get('reports'),
    db.kv.get('orders'),
  ]);
  const settings: Settings = normalizeSettings((settingsRow?.value as Partial<Settings>) ?? {});
  tasks.sort((a, b) => a.order - b.order);
  const reports = (reportsRow?.value as Record<string, number> | undefined) ?? {};
  const orders = ordersRow?.value as OrdersData | undefined;
  return { sites, tasks, logs, visits, days, extras, settings, reports, orders };
}

/** Kaikki data, päivittyy automaattisesti. Virhe palautetaan, ettei sovellus jää "Ladataan…"-tilaan. */
export function useSnapshot(): { snap?: Snapshot; error?: unknown } {
  const [state, setState] = useState<{ snap?: Snapshot; error?: unknown }>({});
  useEffect(() => {
    const sub = liveQuery(loadSnapshot).subscribe({
      next: (snap) => setState({ snap }),
      error: (error) => setState({ error }),
    });
    return () => sub.unsubscribe();
  }, []);
  return state;
}

/** Nykyhetki, päivittyy annetuin välein. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    const onVisible = () => setNow(Date.now());
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [intervalMs]);
  return now;
}

export function formatTimer(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
