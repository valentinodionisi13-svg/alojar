import { BookingsScreen } from "@/modules/bookings";

export default function Page({ searchParams }: { searchParams: Parameters<typeof BookingsScreen>[0]["searchParams"] }) {
  return <BookingsScreen searchParams={searchParams} />;
}

export const instant = false;
