import { notFound } from "next/navigation";

// Public property websites arrive in Phase 5. Until then every site host is a 404.
export default function SiteHome() {
  notFound();
}

// Access gates must resolve before anything is sent: a 404 has to be a real 404.
export const instant = false;
