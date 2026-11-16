"use client";

import { useActionState, useState, type ComponentProps, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { TurnstileWidget } from "@/components/turnstile-widget";
import { brand } from "@/config/brand";
import { completeGuestReset, registerGuest, requestGuestReset, resendGuestCode, signInGuest, verifyGuestEmail } from "./actions";
import type { GuestFormState } from "./schemas";

/** The same forms are used on the guest panel (panel look) and inside a property site (that site's own look). */
export type Skin = "panel" | "site";

const site = {
  input: "min-h-12 w-full border border-black/25 bg-white px-3 text-lg text-neutral-900 [border-radius:calc(var(--radius)/2)] aria-[invalid=true]:border-red-700",
  label: "text-lg font-semibold",
  hint: "text-base text-(--muted)",
  error: "text-base font-semibold text-red-800",
  primary: "inline-flex min-h-14 w-full cursor-pointer items-center justify-center bg-(--main) px-6 text-lg font-semibold [border-radius:var(--radius)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-(--ink) disabled:opacity-60",
  link: "min-h-11 cursor-pointer text-lg underline",
  alert: "bg-red-50 p-4 text-lg font-semibold text-red-900 [border:2px_solid_#991b1b] [border-radius:var(--radius)]",
  notice: "bg-(--surface) p-4 text-lg [border:var(--line)] [border-radius:var(--radius)]",
};

function TextField({ skin, label, name, error, hint, ...props }: { skin: Skin; label: string; name: string; error?: string; hint?: string } & ComponentProps<"input">) {
  if (skin === "panel") return <Field label={label} name={name} error={error} hint={hint} {...props} />;
  const id = props.id ?? name;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={site.label}>{label}</label>
      <input id={id} name={name} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} className={site.input} {...props} />
      {hint ? <p className={site.hint}>{hint}</p> : null}
      {error ? <p id={`${id}-error`} className={site.error}>{error}</p> : null}
    </div>
  );
}

function Submit({ skin, pending, children }: { skin: Skin; pending: boolean; children: ReactNode }) {
  if (skin === "panel") return <Button type="submit" disabled={pending}>{children}</Button>;
  return <button type="submit" disabled={pending} style={{ color: "var(--on-main)" }} className={site.primary}>{children}</button>;
}

function Message({ skin, tone, children }: { skin: Skin; tone: "error" | "notice"; children: ReactNode }) {
  if (skin === "panel") return <Alert tone={tone === "error" ? "danger" : "success"}>{children}</Alert>;
  return <p role={tone === "error" ? "alert" : "status"} className={tone === "error" ? site.alert : site.notice}>{children}</p>;
}

function LinkButton({ skin, onClick, children, type = "button" }: { skin: Skin; onClick?: () => void; children: ReactNode; type?: "button" | "submit" }) {
  const cls = skin === "site" ? site.link : "min-h-11 cursor-pointer text-[15px] text-accent underline";
  return <button type={type} onClick={onClick} className={cls}>{children}</button>;
}

const empty: GuestFormState = {};

type FormBits = { state: GuestFormState; action: (formData: FormData) => void; pending: boolean };

function RegisterForm({ skin, next, state, action, pending }: { skin: Skin; next: string } & FormBits) {
  const t = useTranslations("guest.auth");
  const fe = state.fieldErrors ?? {};
  return (
    <form action={action} className="flex flex-col gap-5" noValidate>
      <input type="hidden" name="next" value={next} />
      <p className={skin === "site" ? "text-lg" : "text-[15px] text-muted"}>{t("register.intro", { brand: brand.name })}</p>
      {state.error ? <Message skin={skin} tone="error">{state.error}</Message> : null}
      <TextField skin={skin} id="reg-firstName" label={t("fields.firstName")} name="firstName" autoComplete="given-name" required maxLength={60} error={fe.firstName} />
      <TextField skin={skin} id="reg-lastName" label={t("fields.lastName")} name="lastName" autoComplete="family-name" required maxLength={60} error={fe.lastName} />
      <TextField skin={skin} id="reg-phone" label={t("fields.phone")} name="phone" type="tel" inputMode="tel" autoComplete="tel" required hint={t("phoneHint")} error={fe.phone} />
      <TextField skin={skin} id="reg-email" label={t("fields.email")} name="email" type="email" autoComplete="email" required error={fe.email} />
      <TextField skin={skin} id="reg-password" label={t("fields.password")} name="password" type="password" autoComplete="new-password" required hint={t("passwordHint")} error={fe.password} />
      <TurnstileWidget resetKey={state} />
      <Submit skin={skin} pending={pending}>{pending ? t("register.sending") : t("register.submit")}</Submit>
    </form>
  );
}

function LoginForm({ skin, next, onForgot, state, action, pending }: { skin: Skin; next: string; onForgot: () => void } & FormBits) {
  const t = useTranslations("guest.auth");
  const fe = state.fieldErrors ?? {};
  return (
    <form action={action} className="flex flex-col gap-5" noValidate>
      <input type="hidden" name="next" value={next} />
      <p className={skin === "site" ? "text-lg" : "text-[15px] text-muted"}>{t("login.intro")}</p>
      {state.error ? <Message skin={skin} tone="error">{state.error}</Message> : null}
      <TextField skin={skin} id="log-email" label={t("fields.email")} name="email" type="email" autoComplete="email" required error={fe.email} />
      <TextField skin={skin} id="log-password" label={t("fields.password")} name="password" type="password" autoComplete="current-password" required error={fe.password} />
      <TurnstileWidget resetKey={state} />
      <Submit skin={skin} pending={pending}>{pending ? t("login.sending") : t("login.submit")}</Submit>
      <div><LinkButton skin={skin} onClick={onForgot}>{t("login.forgot")}</LinkButton></div>
    </form>
  );
}

function VerifyForm({ skin, next, email }: { skin: Skin; next: string; email: string }) {
  const t = useTranslations("guest.auth");
  const [state, action, pending] = useActionState(verifyGuestEmail, empty);
  const [resent, resendAction] = useActionState(resendGuestCode, empty);
  const fe = state.fieldErrors ?? {};
  return (
    <div className="flex flex-col gap-5">
      <h2 className={skin === "site" ? "font-(--heading) text-2xl [font-weight:var(--heading-weight)]" : "text-xl font-semibold tracking-tight"}>{t("verify.title")}</h2>
      <form action={action} className="flex flex-col gap-5" noValidate>
        <input type="hidden" name="next" value={next} />
        <input type="hidden" name="email" value={email} />
        <p className={skin === "site" ? "text-lg" : "text-[15px] text-muted"}>{t("verify.intro", { email })}</p>
        {state.error ? <Message skin={skin} tone="error">{state.error}</Message> : null}
        <TextField skin={skin} id="ver-code" label={t("fields.code")} name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={10} required error={fe.code} />
        <Submit skin={skin} pending={pending}>{pending ? t("verify.sending") : t("verify.submit")}</Submit>
      </form>
      <form action={resendAction} className="flex flex-col gap-3">
        <input type="hidden" name="email" value={email} />
        {resent.notice ? <Message skin={skin} tone="notice">{resent.notice}</Message> : null}
        {resent.error ? <Message skin={skin} tone="error">{resent.error}</Message> : null}
        <div><LinkButton skin={skin} type="submit">{t("verify.resend")}</LinkButton></div>
      </form>
    </div>
  );
}

function ResetFlow({ skin, next, onBack }: { skin: Skin; next: string; onBack: () => void }) {
  const t = useTranslations("guest.auth");
  const [req, reqAction, reqPending] = useActionState(requestGuestReset, empty);
  const [fin, finAction, finPending] = useActionState(completeGuestReset, empty);
  const email = fin.email ?? (req.step === "reset" ? req.email : undefined);
  const heading = <h2 className={skin === "site" ? "font-(--heading) text-2xl [font-weight:var(--heading-weight)]" : "text-xl font-semibold tracking-tight"}>{t("reset.title")}</h2>;

  if (email) {
    const fe = fin.fieldErrors ?? {};
    return (
      <div className="flex flex-col gap-5">
        {heading}
        <form action={finAction} className="flex flex-col gap-5" noValidate>
          <input type="hidden" name="next" value={next} />
          <input type="hidden" name="email" value={email} />
          <p className={skin === "site" ? "text-lg" : "text-[15px] text-muted"}>{t("reset.codeIntro")}</p>
          {fin.error ? <Message skin={skin} tone="error">{fin.error}</Message> : null}
          <TextField skin={skin} id="rst-code" label={t("fields.code")} name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={10} required error={fe.code} />
          <TextField skin={skin} id="rst-password" label={t("reset.newPassword")} name="password" type="password" autoComplete="new-password" required hint={t("passwordHint")} error={fe.password} />
          <Submit skin={skin} pending={finPending}>{t("reset.complete")}</Submit>
        </form>
        <div><LinkButton skin={skin} onClick={onBack}>{t("reset.back")}</LinkButton></div>
      </div>
    );
  }
  const fe = req.fieldErrors ?? {};
  return (
    <div className="flex flex-col gap-5">
      {heading}
      <form action={reqAction} className="flex flex-col gap-5" noValidate>
        <p className={skin === "site" ? "text-lg" : "text-[15px] text-muted"}>{t("reset.intro")}</p>
        {req.error ? <Message skin={skin} tone="error">{req.error}</Message> : null}
        <TextField skin={skin} id="rst-email" label={t("fields.email")} name="email" type="email" autoComplete="email" required error={fe.email} />
        <TurnstileWidget resetKey={req} />
        <Submit skin={skin} pending={reqPending}>{reqPending ? t("reset.sending") : t("reset.submit")}</Submit>
      </form>
      <div><LinkButton skin={skin} onClick={onBack}>{t("reset.back")}</LinkButton></div>
    </div>
  );
}

/**
 * Create an account or sign in, with the email code step inside the same page. `next` is where the guest lands
 * afterwards (a same-site path). On a property site it is the booking page itself.
 */
export function GuestAuth({ next, skin, initial = "register" }: { next: string; skin: Skin; initial?: "register" | "login" }) {
  const t = useTranslations("guest.auth");
  const [mode, setMode] = useState<"register" | "login" | "reset">(initial);
  const [reg, regAction, regPending] = useActionState(registerGuest, empty);
  const [log, logAction, logPending] = useActionState(signInGuest, empty);
  // Sign-up, and a sign-in with an unverified email, both continue with "enter the code".
  const verifyEmail = reg.step === "verify" ? reg.email : log.step === "verify" ? log.email : undefined;

  if (verifyEmail) return <VerifyForm skin={skin} next={next} email={verifyEmail} />;
  if (mode === "reset") return <ResetFlow skin={skin} next={next} onBack={() => setMode("login")} />;

  const tab = (key: "register" | "login") => {
    const active = mode === key;
    const base = skin === "site"
      ? "min-h-12 flex-1 cursor-pointer px-3 text-lg font-semibold [border-radius:calc(var(--radius)/2)]"
      : "min-h-11 flex-1 cursor-pointer rounded-full px-3 text-[15px] font-medium";
    const on = skin === "site" ? "bg-(--main)" : "cta";
    const off = skin === "site" ? "[border:var(--line)]" : "glass-soft";
    return (
      <button key={key} type="button" role="tab" aria-selected={active} onClick={() => setMode(key)} style={active && skin === "site" ? { color: "var(--on-main)" } : undefined} className={`${base} ${active ? on : off}`}>
        {t(`tabs.${key}`)}
      </button>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <div role="tablist" aria-label={t("tabs.label")} className="flex gap-2">{tab("register")}{tab("login")}</div>
      {mode === "register"
        ? <RegisterForm skin={skin} next={next} state={reg} action={regAction} pending={regPending} />
        : <LoginForm skin={skin} next={next} onForgot={() => setMode("reset")} state={log} action={logAction} pending={logPending} />}
    </div>
  );
}
