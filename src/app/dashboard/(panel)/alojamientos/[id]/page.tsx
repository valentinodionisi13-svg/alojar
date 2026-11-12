import { UnitTypeScreen } from "@/modules/accommodations";
import { UnitPhotosSection } from "@/modules/sites";

export default function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ nuevo?: string }> }) {
  return <UnitTypeScreen params={params} searchParams={searchParams} photos={<UnitPhotosSection params={params} />} />;
}

export const instant = false;
