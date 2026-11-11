import type { ReactNode } from "react";
import { brand } from "@/config/brand";

/** Frame shared by every sign-in screen: quiet, centered, one task per screen. */
export function AuthShell({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-8 px-5 py-10">
      <span className="text-xl font-semibold tracking-tight">{brand.name}</span>
      <section className="flex w-full max-w-sm flex-col gap-6 glass rounded-[28px] p-8">
        <header className="flex flex-col gap-1.5">
          <h1 className="text-[26px] font-semibold leading-tight tracking-tight">{title}</h1>
          {intro ? <p className="text-[15px] text-muted">{intro}</p> : null}
        </header>
        {children}
      </section>
    </main>
  );
}
