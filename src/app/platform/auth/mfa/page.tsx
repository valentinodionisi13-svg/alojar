import { MfaScreen } from "@/modules/auth";

export default function Page({ searchParams }: { searchParams: Promise<{ next?: string; reauth?: string }> }) {
  return <MfaScreen searchParams={searchParams} />;
}

export const instant = false;
