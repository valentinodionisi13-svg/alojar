"use client";

import { useTransition } from "react";
import { setTheme } from "@/lib/theme/actions";
import { THEMES, type ThemeChoice } from "@/lib/theme/theme";

export function ThemeSwitch({
  current,
  label,
  labels,
}: {
  current: ThemeChoice;
  label: string;
  labels: Record<ThemeChoice, string>;
}) {
  const [pending, start] = useTransition();
  return (
    <div role="group" aria-label={label} className="flex rounded-full bg-white/10 p-0.5">
      {THEMES.map((value) => (
        <button
          key={value}
          type="button"
          disabled={pending}
          aria-pressed={current === value}
          onClick={() => start(() => setTheme(value))}
          className={`min-h-9 flex-1 cursor-pointer rounded-full px-2 text-[13px] transition-colors ${
            current === value ? "bg-white/90 font-semibold text-[#0c1a14]" : "text-white/75 hover:bg-white/10"
          }`}
        >
          {labels[value]}
        </button>
      ))}
    </div>
  );
}
