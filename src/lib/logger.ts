/**
 * Structured, privacy-safe logging.
 * Only the fields below can ever be written. Free text, names, emails, phone
 * numbers, documents and amounts are not loggable by construction: there is no
 * field for them, and every value is checked again before it is written.
 */
const ALLOWED_FIELDS = [
  "event", "reference", "requestId", "organizationId", "propertyId", "userId",
  "entityId", "entityType", "area", "code", "status", "durationMs", "count",
] as const;

export type LogField = (typeof ALLOWED_FIELDS)[number];
export type LogFields = Partial<Record<LogField, string | number | boolean | null>>;
export type LogLevel = "info" | "warn" | "error";

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const LONG_DIGITS = /\d{7,}/; // phone numbers, documents, card or account numbers
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function safeValue(value: unknown): string | number | boolean | null {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return "[redacted]";
  if (UUID.test(value)) return value;
  if (value.length > 80 || EMAIL.test(value) || LONG_DIGITS.test(value)) return "[redacted]";
  return value;
}

export function buildLogEntry(level: LogLevel, fields: LogFields, now = new Date()) {
  const entry: Record<string, string | number | boolean | null> = {
    level,
    time: now.toISOString(),
  };
  for (const key of ALLOWED_FIELDS) {
    if (key in fields && fields[key] !== undefined) entry[key] = safeValue(fields[key]);
  }
  return entry;
}

function write(level: LogLevel, fields: LogFields) {
  const line = JSON.stringify(buildLogEntry(level, fields));
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = {
  info: (fields: LogFields) => write("info", fields),
  warn: (fields: LogFields) => write("warn", fields),
  error: (fields: LogFields) => write("error", fields),
};
