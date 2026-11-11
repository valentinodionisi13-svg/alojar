import { LoginScreen } from "@/modules/auth";

export default function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  return <LoginScreen searchParams={searchParams} />;
}

export const instant = false;
