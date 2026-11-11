import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getMemberContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { SettingsForm } from "./forms";

export async function SettingsScreen() {
  const context = await getMemberContext();
  if (!context?.permissions.has("organization.manage")) notFound();
  const t = await getTranslations("settings");
  const supabase = await createClient();
  const { data: org } = await supabase.from("organizations").select("name, contact_name, contact_email").maybeSingle();
  if (!org) notFound();
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-[15px] text-muted">{t("intro")}</p>
      </header>
      <SettingsForm values={{ name: org.name, contactName: org.contact_name ?? "", contactEmail: org.contact_email ?? "" }} />
    </div>
  );
}
