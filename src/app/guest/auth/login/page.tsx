import { GuestAuthScreen } from "@/modules/guest-accounts";

export default function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  return <GuestAuthScreen searchParams={searchParams} initial="login" />;
}

export const instant = false;
