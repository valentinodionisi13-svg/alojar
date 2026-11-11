import { InvitationScreen } from "@/modules/auth";

export default function Page({ params }: { params: Promise<{ token: string }> }) {
  return <InvitationScreen params={params} />;
}

export const instant = false;
