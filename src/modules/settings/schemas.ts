import { z } from "zod";

const optionalText = z
  .string()
  .trim()
  .max(120, { error: "contactLong" })
  .transform((v) => (v === "" ? null : v));

export const organizationSchema = z.object({
  name: z.string().trim().min(1, { error: "nameRequired" }).max(120, { error: "nameLong" }),
  contactName: optionalText,
  contactEmail: z
    .string()
    .trim()
    .toLowerCase()
    .max(200)
    .transform((v) => (v === "" ? null : v))
    .pipe(z.email({ error: "invalidEmail" }).nullable()),
});

export type SettingsState = {
  error?: string;
  saved?: boolean;
  fieldErrors?: Partial<Record<"name" | "contactName" | "contactEmail", string>>;
};
