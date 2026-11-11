import { AccommodationsScreen } from "@/modules/accommodations";

export default function Page({ searchParams }: { searchParams: Parameters<typeof AccommodationsScreen>[0]["searchParams"] }) {
  return <AccommodationsScreen searchParams={searchParams} />;
}

export const instant = false;
