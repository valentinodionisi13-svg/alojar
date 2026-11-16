import { GuestBookingScreen } from "@/modules/guest-accounts";

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return <GuestBookingScreen params={params} />;
}

export const instant = false;
