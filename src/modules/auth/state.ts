import type { FieldErrors } from "./schemas";

export type FormState = {
  error?: string;
  fieldErrors?: FieldErrors;
  done?: boolean;
};

export type EnrollState = {
  error?: string;
  factorId?: string;
  qr?: string;
  secret?: string;
};
