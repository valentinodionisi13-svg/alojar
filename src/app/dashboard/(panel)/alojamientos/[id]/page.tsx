import { UnitTypeScreen } from "@/modules/accommodations";

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return <UnitTypeScreen params={params} />;
}

export const instant = false;
