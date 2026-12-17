import Dexie, { type Table } from 'dexie';
import type { ExtraTask, Settings, Site, Task, TaskLog, Visit, WorkDay } from './schema';
import { normalizeSettings } from './schema';

export interface KV {
  key: string;
  value: unknown;
}

export class SiivousDB extends Dexie {
  sites!: Table<Site, string>;
  tasks!: Table<Task, string>;
  days!: Table<WorkDay, string>;
  visits!: Table<Visit, string>;
  logs!: Table<TaskLog, string>;
  extras!: Table<ExtraTask, string>;
  kv!: Table<KV, string>;

  constructor() {
    super('siivoushommat');
    this.version(1).stores({
      sites: 'id, order',
      tasks: 'id, siteId',
      days: 'date',
      visits: 'id, date, siteId',
      logs: 'id, date, taskId, visitId',
      extras: 'id, date',
      kv: 'key',
    });
  }
}

export const db = new SiivousDB();

export async function getSettings(): Promise<Settings> {
  const row = await db.kv.get('settings');
  return normalizeSettings((row?.value as Partial<Settings>) ?? {});
}

export async function saveSettings(s: Settings): Promise<void> {
  await db.kv.put({ key: 'settings', value: s });
}
