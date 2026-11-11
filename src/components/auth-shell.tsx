import type { ReactNode } from "react";
import { brand } from "@/config/brand";

/** Frame shared by every sign-in screen: quiet, centered, one task per screen. */
export function AuthShell({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-8 bg-surface px-5 py-10">
      <span className="text-xl font-semibold tracking-tight">{brand.name}</span>
      <section className="flex w-full max-w-sm flex-col gap-6 rounded-panel bg-background p-7 shadow-[0_1px_2px_rgba(0,0,0,0.06),0_0_0_1px_var(--ring-soft)]">
        <header className="flex flex-col gap-1.5">
          <h1 className="text-[26px] font-semibold leading-tight tracking-tight">{title}</h1>
          {intro ? <p className="text-[15px] text-muted">{intro}</p> : null}
        </header>
        {children}
      </section>
    </main>
  );
}
