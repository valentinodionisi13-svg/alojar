/**
 * Permission catalog. Mirrors public.permissions (seeded by migration); a test
 * fails if the two ever diverge. Add a permission = migration + this list.
 */
export const PERMISSIONS = [
  "organization.manage",
  "users.manage",
  "roles.manage",
  "billing.view",
  "audit.view",
  "properties.view",
  "properties.manage",
  "units.manage",
  "rates.manage",
  "availability.manage",
  "bookings.view",
  "bookings.create",
  "bookings.update",
  "bookings.cancel",
  "checkin.manage",
  "guests.view",
  "guests.manage",
  "finance.view",
  "payments.record",
  "payments.refund",
  "payment_accounts.manage",
  "site.manage",
  "reports.view",
  "reports.export",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const SYSTEM_ROLES = ["owner", "admin", "receptionist", "staff"] as const;
export type SystemRole = (typeof SYSTEM_ROLES)[number];

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}
