import { notFound } from "next/navigation";
import { getMemberContext } from "@/lib/auth/context";

// Placeholder until the organization panel screens are built.
export default async function DashboardHome() {
  const context = await getMemberContext();
  if (!context) notFound();
  return null;
}

// Access gates must resolve before anything is sent: a 404 has to be a real 404.
export const instant = false;
