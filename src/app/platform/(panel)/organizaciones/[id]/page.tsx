import { OrganizationDetailScreen } from "@/modules/platform";

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return <OrganizationDetailScreen params={params} />;
}

export const instant = false;
