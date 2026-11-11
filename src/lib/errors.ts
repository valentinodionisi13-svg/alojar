import { randomUUID } from "node:crypto";

export type AppErrorCode =
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "validation"
  | "plan_limit_reached"
  | "organization_suspended"
  | "mfa_required"
  | "conflict"
  | "internal";

/**
 * Error safe to show to a user. `reference` is the code a customer passes to
 * support; it links to the technical log entry and carries no personal data.
 */
export class AppError extends Error {
  readonly reference: string;
  constructor(
    readonly code: AppErrorCode,
    message?: string,
    readonly details?: Record<string, string | number | boolean>,
  ) {
    super(message ?? code);
    this.name = "AppError";
    this.reference = newReference();
  }
}

export function newReference(): string {
  return randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase();
}

/** Maps a database error raised by our SQL functions/triggers to an AppError. */
export function fromDatabaseError(error: { code?: string; message?: string }): AppError {
  const message = error.message ?? "";
  if (message.startsWith("plan_limit_reached")) {
    return new AppError("plan_limit_reached", message, { limit: message.split(":")[1] ?? "" });
  }
  if (message.includes("mfa_reauthentication_required")) return new AppError("mfa_required");
  if (error.code === "42501" || message === "forbidden") return new AppError("forbidden");
  if (error.code === "23505" || error.code === "23P01") return new AppError("conflict");
  if (error.code === "P0001") return new AppError("validation", message);
  return new AppError("internal");
}
