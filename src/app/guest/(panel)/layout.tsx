import type { ReactNode } from "react";
import { GuestPanelLayout } from "@/modules/guest-accounts";

// Every screen depends on the signed-in guest, so none has a static shell to validate.
export const instant = false;

export default function Layout({ children }: { children: ReactNode }) {
  return <GuestPanelLayout>{children}</GuestPanelLayout>;
}
