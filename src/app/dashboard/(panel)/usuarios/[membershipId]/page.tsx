import { AccessScreen } from "@/modules/users";

export default function Page({ params }: { params: Promise<{ membershipId: string }> }) {
  return <AccessScreen params={params} />;
}

export const instant = false;
