import { DashboardScreen } from "@/modules/platform";

// The gate is real: anyone but the MFA-verified platform owner gets a 404.
export default function PlatformHome() {
  return <DashboardScreen />;
}

export const instant = false;
