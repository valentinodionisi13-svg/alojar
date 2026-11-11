import { NewUnitTypeScreen } from "@/modules/accommodations";

export default function Page({ searchParams }: { searchParams: Parameters<typeof NewUnitTypeScreen>[0]["searchParams"] }) {
  return <NewUnitTypeScreen searchParams={searchParams} />;
}

export const instant = false;
