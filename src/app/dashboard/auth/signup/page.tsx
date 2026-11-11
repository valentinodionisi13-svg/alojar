import { SignUpScreen } from "@/modules/auth";

export default function Page({ searchParams }: { searchParams: Promise<{ invitation?: string }> }) {
  return <SignUpScreen searchParams={searchParams} />;
}

export const instant = false;
