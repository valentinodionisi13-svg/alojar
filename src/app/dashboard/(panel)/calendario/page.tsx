import { CalendarScreen } from "@/modules/accommodations";

export default function Page({ searchParams }: { searchParams: Parameters<typeof CalendarScreen>[0]["searchParams"] }) {
  return <CalendarScreen searchParams={searchParams} />;
}

export const instant = false;
