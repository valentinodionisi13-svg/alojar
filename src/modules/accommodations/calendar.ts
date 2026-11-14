import { addDays } from "./schemas";

/** Monday of the week that contains `date` (ISO yyyy-mm-dd, no time zones involved). */
export function mondayOf(date: string): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(date, day === 0 ? -6 : 1 - day);
}

export function weekDays(monday: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

export type Span = { from: string; to: string }; // [from, to) like the database

export type Columns = { start: number; end: number; cutBefore: boolean; cutAfter: boolean };

/**
 * Where a stay sits inside a run of `length` days starting at `first`, as CSS grid
 * columns (1-based, end exclusive). Returns null when it does not touch the run.
 */
export function columnsInRange(first: string, length: number, span: Span): Columns | null {
  const last = addDays(first, length);
  if (span.to <= first || span.from >= last) return null;
  const from = span.from < first ? first : span.from;
  const to = span.to > last ? last : span.to;
  const base = Date.parse(`${first}T00:00:00Z`);
  const start = Math.round((Date.parse(`${from}T00:00:00Z`) - base) / 86_400_000) + 1;
  const end = Math.round((Date.parse(`${to}T00:00:00Z`) - base) / 86_400_000) + 1;
  return { start, end, cutBefore: span.from < first, cutAfter: span.to > last };
}

/** Same, for a 7-day week. */
export function columnsInWeek(monday: string, span: Span): Columns | null {
  return columnsInRange(monday, 7, span);
}

/** First day of the month that contains `date` (yyyy-mm-dd). */
export function monthStart(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

/** First day of the month `delta` months away from the month of `first`. */
export function shiftMonth(first: string, delta: number): string {
  const d = new Date(`${monthStart(first)}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + delta);
  return d.toISOString().slice(0, 10);
}

/** Every day of the month that starts at `first`. */
export function monthDays(first: string): string[] {
  const length = Math.round((Date.parse(`${shiftMonth(first, 1)}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000);
  return Array.from({ length }, (_, i) => addDays(first, i));
}

/** Parses "[2027-01-10,2027-01-15)" as PostgREST returns a daterange. */
export function parseRange(value: string): Span | null {
  const m = /^\[(\d{4}-\d{2}-\d{2}),(\d{4}-\d{2}-\d{2})\)$/.exec(value);
  return m ? { from: m[1]!, to: m[2]! } : null;
}

/** Free slots of a pooled type per day: total slots minus the ones occupied that night. */
export function freePerDay(days: string[], slotIds: string[], occupied: { unitId: string; span: Span }[]): number[] {
  return days.map((day) => {
    const busy = new Set(occupied.filter((o) => o.span.from <= day && day < o.span.to).map((o) => o.unitId));
    return slotIds.filter((id) => !busy.has(id)).length;
  });
}
