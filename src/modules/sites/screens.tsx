import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Alert } from "@/components/ui/alert";
import { brand } from "@/config/brand";
import { getMemberContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { SiteForm } from "./forms";
import { PhotosEditor } from "./photos-editor";
import { defaultContent, readContent, suggestSubdomain } from "./schemas";
import { TEMPLATES, type TemplateKey } from "./templates";

type PropertyRow = { id: string; name: string; slug: string };

/** Where an administrator chooses the template, address, look and texts of a property's public site. */
export async function SiteScreen({ searchParams }: { searchParams: Promise<{ propiedad?: string }> }) {
  const context = await getMemberContext();
  if (!context?.permissions.has("site.manage")) notFound();
  const t = await getTranslations("sites");
  const search = await searchParams;
  const supabase = await createClient();

  const { data } = await supabase
    .from("properties")
    .select("id, name, slug")
    .eq("status", "active")
    .is("archived_at", null)
    .order("name");
  const properties = (data ?? []) as PropertyRow[];
  const property = properties.find((p) => p.id === search.propiedad) ?? properties[0];

  if (!property) {
    return (
      <div className="flex flex-col gap-6">
        <h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1>
        <div className="glass-soft rounded-panel p-6"><p className="font-medium">{t("noProperties")}</p></div>
      </div>
    );
  }

  const { data: site } = await supabase.from("property_sites").select("subdomain, template, published, content").eq("property_id", property.id).maybeSingle();
  const { data: unitRows } = await supabase.from("unit_types").select("id, name").eq("property_id", property.id).order("name");
  const template: TemplateKey = TEMPLATES.find((k) => k === site?.template) ?? "cabanas";

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-[15px] text-muted">{t("intro")}</p>
      </header>

      {properties.length > 1 ? (
        <nav aria-label={t("propertyPicker")} className="flex flex-wrap gap-2">
          {properties.map((p) => (
            <Link
              key={p.id}
              href={`/sitio?propiedad=${p.id}`}
              aria-current={p.id === property.id ? "true" : undefined}
              className={`flex min-h-11 items-center rounded-full px-4 text-[14px] ${p.id === property.id ? "cta text-accent-contrast" : "glass-soft hover:bg-white/70"}`}
            >
              {p.name}
            </Link>
          ))}
        </nav>
      ) : null}

      <Alert tone="info">{t("noPublicPageYet")}</Alert>

      <SiteForm
        key={property.id}
        rootDomain={brand.rootDomain}
        initial={{
          propertyId: property.id,
          subdomain: site?.subdomain ?? suggestSubdomain(property.slug),
          template,
          published: site?.published ?? false,
          content: site ? readContent(site.content) : defaultContent(),
        }}
      />

      <PhotosEditor
        key={`fotos-${property.id}-${site ? "s" : "n"}`}
        propertyId={property.id}
        hasSite={Boolean(site)}
        initial={site ? readContent(site.content).media : defaultContent().media}
        unitTypes={(unitRows ?? []) as { id: string; name: string }[]}
      />
    </div>
  );
}
