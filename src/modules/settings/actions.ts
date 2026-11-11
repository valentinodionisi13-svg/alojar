"use server";

import { getTranslations } from "next-intl/server";
import { requirePermission } from "@/lib/auth/context";
import { fromDatabaseError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { organizationSchema, type SettingsState } from "./schemas";

export async function updateOrganization(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  const parsed = organizationSchema.safeParse({
    name: formData.get("name"),
    contactName: formData.get("contactName") ?? "",
    contactEmail: formData.get("contactEmail") ?? "",
  });
  if (!parsed.success) {
    const [t, auth] = [await getTranslations("settings.errors"), await getTranslations("auth.errors")];
    const fieldErrors: SettingsState["fieldErrors"] = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if ((key === "name" || key === "contactName" || key === "contactEmail") && !fieldErrors[key]) {
        fieldErrors[key] = key === "contactEmail" ? auth("invalidEmail") : t(issue.message as never);
      }
    }
    return { fieldErrors };
  }

  const context = await requirePermission("organization.manage");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organizations")
    .update({ name: parsed.data.name, contact_name: parsed.data.contactName, contact_email: parsed.data.contactEmail })
    .eq("id", context.organizationId)
    .select("id");
  // RLS filters rows silently; the usual reason for no row back is a suspended account.
  if (!error && !data?.length) {
    return { error: (await getTranslations("errors"))("organizationSuspended") };
  }
  if (error) {
    const app = fromDatabaseError(error);
    logger.error({ event: "settings.update_failed", reference: app.reference, organizationId: context.organizationId, code: app.code });
    const errors = await getTranslations("errors");
    return { error: app.code === "organization_suspended" ? errors("organizationSuspended") : errors("generic", { reference: app.reference }) };
  }
  return { saved: true };
}
