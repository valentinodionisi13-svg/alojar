import { BookingScreen } from "@/modules/bookings";

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return <BookingScreen params={params} />;
}

export const instant = false;
