import { HomeScreen } from "@/modules/home";

export default function DashboardHome() {
  return <HomeScreen />;
}

// Access gates must resolve before anything is sent: a 404 has to be a real 404.
export const instant = false;
