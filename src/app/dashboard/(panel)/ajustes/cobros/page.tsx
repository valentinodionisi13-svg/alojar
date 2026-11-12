import { CollectionsScreen } from "@/modules/payments";

export default async function Page({ searchParams }: { searchParams: Promise<{ result?: string; error?: string }> }) {
  const { result, error } = await searchParams;
  return <CollectionsScreen result={result ?? error} />;
}

export const instant = false;
