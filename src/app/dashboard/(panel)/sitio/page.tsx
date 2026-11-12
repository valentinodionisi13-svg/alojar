import { SiteScreen } from "@/modules/sites";

export default function Page({ searchParams }: { searchParams: Promise<{ propiedad?: string }> }) {
  return <SiteScreen searchParams={searchParams} />;
}

export const instant = false;
