import type { ReactNode } from "react";

const tones = {
  danger: "bg-danger-tint text-danger",
  success: "bg-success-tint text-success",
  info: "bg-accent-tint text-accent",
} as const;

export function Alert({ tone = "danger", children }: { tone?: keyof typeof tones; children: ReactNode }) {
  return (
    <p role={tone === "danger" ? "alert" : "status"} className={`glass-soft rounded-control px-3 py-2.5 text-sm ${tones[tone]}`}>
      {children}
    </p>
  );
}
