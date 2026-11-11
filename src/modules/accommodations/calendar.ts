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

/**
 * Where a stay sits inside a 7-day week as CSS grid columns (1-based, end exclusive).
 * Returns null when it does not touch the week.
 */
export function columnsInWeek(monday: string, span: Span): { start: number; end: number; cutBefore: boolean; cutAfter: boolean } | null {
  const weekEnd = addDays(monday, 7);
  if (span.to <= monday || span.from >= weekEnd) return null;
  const from = span.from < monday ? monday : span.from;
  const to = span.to > weekEnd ? weekEnd : span.to;
  const start = Math.round((Date.parse(`${from}T00:00:00Z`) - Date.parse(`${monday}T00:00:00Z`)) / 86_400_000) + 1;
  const end = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${monday}T00:00:00Z`)) / 86_400_000) + 1;
  return { start, end, cutBefore: span.from < monday, cutAfter: span.to > weekEnd };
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
