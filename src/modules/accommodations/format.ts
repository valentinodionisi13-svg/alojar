/** Display only: amounts are stored as integer minor units and never computed with floats. */
export function formatMoney(minor: number | string, currency: string): string {
  const value = Number(minor) / 100;
  const whole = Number.isInteger(value);
  return new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(value);
}

/** Back to the text a person edits: 8500050 -> "85.000,50". */
export function minorToInput(minor: number | string): string {
  const n = Number(minor);
  const whole = Math.trunc(n / 100);
  const cents = n % 100;
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return cents ? `${grouped},${String(cents).padStart(2, "0")}` : grouped;
}

export function formatDay(date: string, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }): string {
  return new Intl.DateTimeFormat("es-AR", { ...options, timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

export function todayIn(timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
}
