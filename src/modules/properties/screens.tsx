import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { buttonClass } from "@/components/ui/button";
import { getMemberContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { setDepositPercent, setPropertyStatus } from "./actions";
import { NewPropertyForm } from "./forms";

export async function PropertiesScreen() {
  const context = await getMemberContext();
  if (!context?.permissions.has("properties.view")) notFound();
  const t = await getTranslations("properties");
  const canManage = context.permissions.has("properties.manage");

  const supabase = await createClient();
  const { data: properties } = await supabase
    .from("properties")
    .select("id, name, status, currency, deposit_percent")
    .is("archived_at", null)
    .order("name");

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1>
          <p className="text-[15px] text-muted">{t("intro")}</p>
        </div>
        {canManage ? <Link href="/propiedades/nueva" className={buttonClass("primary")}>{t("new")}</Link> : null}
      </header>

      {!properties?.length ? (
        <div className="flex flex-col gap-1 glass-soft rounded-panel p-6">
          <p className="font-medium">{t("empty")}</p>
          {canManage ? <p className="text-[15px] text-muted">{t("emptyAction")}</p> : null}
        </div>
      ) : (
        <ul className="flex flex-col divide-y divide-line glass rounded-panel">
          {properties.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
              <div className="flex flex-col gap-0.5">
                <span className="font-medium">{p.name}</span>
                <span className="text-[13px] text-muted">{p.currency}</span>
                {canManage ? (
                  <form action={setDepositPercent} className="mt-2 flex flex-wrap items-end gap-2">
                    <input type="hidden" name="propertyId" value={p.id} />
                    <div className="flex flex-col gap-1">
                      <label htmlFor={`deposit-${p.id}`} className="text-[13px] text-muted">{t("deposit")}</label>
                      <input id={`deposit-${p.id}`} name="percent" type="number" min={0} max={100} step={1} defaultValue={p.deposit_percent} className="min-h-11 w-24 glass-input rounded-control px-3 text-[15px]" />
                    </div>
                    <button type="submit" className="min-h-11 px-2 text-sm underline">{t("saveDeposit")}</button>
                  </form>
                ) : <span className="text-[13px] text-muted">{t("depositValue", { percent: p.deposit_percent })}</span>}
              </div>
              <div className="flex items-center gap-3">
                <span className={`rounded-full px-2.5 py-1 text-[13px] ${p.status === "active" ? "bg-success-tint text-success" : "bg-surface text-muted"}`}>
                  {t(`status.${p.status as "active" | "inactive"}`)}
                </span>
                {canManage ? (
                  <form action={setPropertyStatus}>
                    <input type="hidden" name="propertyId" value={p.id} />
                    <input type="hidden" name="status" value={p.status === "active" ? "inactive" : "active"} />
                    <button type="submit" className="min-h-11 px-2 text-sm underline">
                      {p.status === "active" ? t("deactivate") : t("activate")}
                    </button>
                  </form>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export async function NewPropertyScreen() {
  const context = await getMemberContext();
  if (!context?.permissions.has("properties.manage")) notFound();
  const t = await getTranslations("properties.form");
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1>
      <NewPropertyForm />
    </div>
  );
}
