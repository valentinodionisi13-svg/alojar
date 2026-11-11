# 0014 — Design system: "Azul tinta" with liquid glass

Status: accepted (product owner chose direction E3 on 2026-11-11)

## Context
The panel needs a visual identity that is calm, readable and not generic.
The brand name is provisional (rule 16), so the look must be restyled from one place.

## Decision
- Direction: white surfaces, near-black text, deep ink blue accent (`#1F3A5F`), one sans family (Geist).
- Centre of the product: the week calendar (stays as bars, detail panel on the side).
- All colors, radii, fonts and easing live as CSS variables in `src/app/globals.css`
  and are exposed to Tailwind as semantic utilities (`bg-accent`, `text-muted`, `border-line`).
  Components never use raw hex values.
- Light theme only for now. No automatic dark mode.
- Motion answers user actions (opening, selecting, confirming). `prefers-reduced-motion` is respected.
- Minimum touch target 44px on interactive elements. Visible focus ring on every control.

## Consequences
- Changing accent, fonts or corner radius is a one-file change.
- Status colors (success / warning / danger) are provisional and will be reviewed with real screens.
- Geist is self-hosted through the `geist` package (approved by the product owner, 2026-11-11),
  loaded with `next/font/local`: no request to Google at runtime.

## Amendment 2026-11-11: liquid glass
The product owner approved a liquid-glass treatment over the same ink-blue direction.
- A blurred blue scene sits fixed behind every screen (`body::before` in `globals.css`).
- Surfaces use the utilities `.glass`, `.glass-soft`, `.glass-input` and `.glass-dark`
  (translucent gradient, `backdrop-filter` blur, white inner highlight). Primary buttons use `.cta`.
- The Super Admin menu uses `.glass-dark` so the platform area is recognisable at a glance.
- Browsers without `backdrop-filter` fall back to near-opaque surfaces.
- Text contrast stays on the semantic tokens; nothing about permissions or behavior changed.
