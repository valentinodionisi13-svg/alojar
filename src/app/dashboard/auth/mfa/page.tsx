import { MfaScreen } from "@/modules/auth";

export default function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  return <MfaScreen searchParams={searchParams} />;
}

export const instant = false;
