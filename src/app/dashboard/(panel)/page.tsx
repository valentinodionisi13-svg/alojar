import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getMemberContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";

export default async function DashboardHome() {
  const context = await getMemberContext();
  if (!context) notFound();
  const t = await getTranslations("home");

  const supabase = await createClient();
  const { data: organization } = await supabase.from("organizations").select("name").maybeSingle();
  const { count } = context.permissions.has("properties.view")
    ? await supabase.from("properties").select("id", { count: "exact", head: true }).is("archived_at", null)
    : { count: null };

  return (
    <div className="flex flex-col gap-2">
      <h1 className="text-[28px] font-semibold tracking-tight">{organization?.name ?? t("welcome")}</h1>
      {count !== null ? <p className="text-[15px] text-muted">{t("propertiesCount", { count })}</p> : null}
    </div>
  );
}

// Access gates must resolve before anything is sent: a 404 has to be a real 404.
export const instant = false;
