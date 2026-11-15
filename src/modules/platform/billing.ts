// Pure helpers for the platform dashboard: no database, no UI.

export const paymentStates = ["overdue", "unpaid", "trial", "paid", "inactive"] as const;
export type PaymentState = (typeof paymentStates)[number];

/** Row returned by public.platform_organizations_overview(). */
export type OverviewRow = {
  organization_id: string;
  name: string;
  org_status: "active" | "suspended" | "deactivated";
  plan_name: string | null;
  price_minor: number | null;
  currency: string | null;
  payment_state: PaymentState;
  period_end: string | null;
  last_payment_on: string | null;
  properties: number;
  units: number;
  users: number;
  max_properties: number | null;
  max_units: number | null;
  max_users: number | null;
  sites_published: number;
  bookings_30d: number;
  last_activity: string | null;
};

/** Row returned by public.platform_dashboard(). */
export type DashboardRow = {
  organizations_active: number;
  organizations_suspended: number;
  organizations_deactivated: number;
  properties: number;
  units: number;
  users: number;
  sites_published: number;
  bookings_30d: number;
  paid: number;
  overdue: number;
  unpaid: number;
  trial: number;
  expected_monthly_minor: number;
  collected_30d_minor: number;
};

export const paymentTone: Record<PaymentState, string> = {
  paid: "bg-success-tint text-success",
  overdue: "bg-danger-tint text-danger",
  unpaid: "bg-warning-tint text-warning",
  trial: "bg-accent-tint text-accent",
  inactive: "bg-glass-soft text-muted",
};

/** The ones that need the owner's attention come first, then by name. */
export function sortByAttention<T extends { payment_state: PaymentState; name: string }>(rows: T[]): T[] {
  const rank = (s: PaymentState) => paymentStates.indexOf(s);
  return [...rows].sort((a, b) => rank(a.payment_state) - rank(b.payment_state) || a.name.localeCompare(b.name, "es"));
}

export function needsAttention(state: PaymentState): boolean {
  return state === "overdue" || state === "unpaid";
}

/** Postgres returns one-row tables as arrays; bigint columns can arrive as numbers or strings. */
export function firstRow<T>(data: unknown): T | null {
  return Array.isArray(data) && data.length ? (data[0] as T) : null;
}

/** Minor units to whole pesos for an input field, without separators. */
export function minorToInput(minor: number | null | undefined): string {
  return minor && minor > 0 ? String(Math.round(minor / 100)) : "";
}

/** Today's date in Argentina as yyyy-mm-dd. */
export function todayInArgentina(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(now);
}
