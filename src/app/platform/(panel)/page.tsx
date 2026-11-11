import { redirect } from "next/navigation";
import { requirePlatformOwner } from "@/lib/auth/context";

// The gate is real: anyone but the MFA-verified platform owner gets a 404.
export default async function PlatformHome() {
  await requirePlatformOwner();
  redirect("/organizaciones");
}

// Access gates must resolve before anything is sent: a 404 has to be a real 404.
export const instant = false;
