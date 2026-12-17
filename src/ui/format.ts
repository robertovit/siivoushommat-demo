import type { Frequency, Weekday } from '../db/schema';
import { WEEKDAY_SHORT } from '../lib/dates';

export function freqLabel(f: Frequency): string {
  if (f.type === 'weekly') return f.everyWeeks && f.everyWeeks > 1 ? `joka ${f.everyWeeks}. vk` : `${f.times}x/vk`;
  if (f.type === 'interval') return `${f.days} pv välein`;
  return f.everyMonths === 1 ? '1x/kk' : `joka ${f.everyMonths}. kk`;
}

export function daysLabel(days: Weekday[]): string {
  return days.map((d) => WEEKDAY_SHORT[d]).join(' ');
}
