import { NewBookingScreen } from "@/modules/bookings";

export default function Page({ searchParams }: { searchParams: Parameters<typeof NewBookingScreen>[0]["searchParams"] }) {
  return <NewBookingScreen searchParams={searchParams} />;
}

export const instant = false;
