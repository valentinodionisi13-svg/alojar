"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import type { ZodError } from "zod";
import { requirePermission } from "@/lib/auth/context";
import { fromDatabaseError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { readContent, siteSchema, type FormState } from "./schemas";

async function invalid(error: ZodError): Promise<FormState> {
  const t = await getTranslations("sites.errors");
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    // content.contact.whatsapp -> contactWhatsapp, content.heroTitle -> heroTitle
    const path = issue.path.filter((p) => p !== "content").map(String);
    const key = path.length > 1 ? path[0] + path[1].charAt(0).toUpperCase() + path[1].slice(1) : (path[0] ?? "form");
    if (!fieldErrors[key]) {
      try {
        fieldErrors[key] = t(issue.message as never);
      } catch {
        fieldErrors[key] = t("invalidValue");
      }
    }
  }
  return { fieldErrors };
}

function sectionsFrom(raw: FormDataEntryValue | null): unknown {
  try {
    return JSON.parse(typeof raw === "string" ? raw : "[]");
  } catch {
    return [];
  }
}

/** Creates or updates the site of one property. The organization comes from the session, never from the form. */
export async function saveSite(_prev: FormState, formData: FormData): Promise<FormState> {
  const custom = formData.get("accentCustom")?.toString().trim();
  const parsed = siteSchema.safeParse({
    propertyId: formData.get("propertyId"),
    subdomain: formData.get("subdomain")?.toString() ?? "",
    template: formData.get("template"),
    published: formData.get("published") === "on",
    content: {
      heroTitle: formData.get("heroTitle")?.toString() ?? "",
      heroSubtitle: formData.get("heroSubtitle")?.toString() ?? "",
      about: formData.get("about")?.toString() ?? "",
      accent: custom || formData.get("accent")?.toString() || "",
      fontPair: formData.get("fontPair"),
      sections: sectionsFrom(formData.get("sections")),
      contact: {
        whatsapp: formData.get("contactWhatsapp")?.toString() ?? "",
        email: formData.get("contactEmail")?.toString() ?? "",
        address: formData.get("contactAddress")?.toString() ?? "",
        instagram: formData.get("contactInstagram")?.toString() ?? "",
      },
    },
  });
  if (!parsed.success) return invalid(parsed.error);

  const context = await requirePermission("site.manage");
  const supabase = await createClient();
  const { propertyId, subdomain, template, published } = parsed.data;
  const { data: current } = await supabase.from("property_sites").select("id, content").eq("property_id", propertyId).maybeSingle();
  // The form never carries photos: whatever was uploaded stays.
  const content = { ...parsed.data.content, media: current ? readContent(current.content).media : parsed.data.content.media };

  const existing = current;
  const { error } = existing
    ? await supabase.from("property_sites").update({ subdomain, template, published, content }).eq("id", existing.id)
    : await supabase
        .from("property_sites")
        .insert({ organization_id: context.organizationId, property_id: propertyId, subdomain, template, published, content });

  if (error) {
    const t = await getTranslations("sites.errors");
    if (error.code === "23505") return { fieldErrors: { subdomain: t("subdomainTaken") } };
    if (error.message?.includes("organization_suspended")) return { error: t("organization_suspended") };
    const app = fromDatabaseError(error);
    logger.error({ event: "sites.save_failed", reference: app.reference, organizationId: context.organizationId, code: app.code });
    return { error: (await getTranslations("errors"))("generic", { reference: app.reference }) };
  }
  revalidatePath("/sitio");
  return { done: true };
}
