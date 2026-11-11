import { getTranslations } from "next-intl/server";
import { brand } from "@/config/brand";

export default async function HomePage() {
  const t = await getTranslations("home");
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-2 p-8">
      <h1 className="text-2xl font-semibold">{t("title", { brand: brand.name })}</h1>
      <p className="text-sm opacity-70">{t("tagline")}</p>
    </main>
  );
}
