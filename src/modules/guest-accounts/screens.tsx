import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { AuthShell } from "@/components/auth-shell";
import { Logo } from "@/components/logo";
import { NavLinks, type NavItem } from "@/components/nav-links";
import { buttonClass } from "@/components/ui/button";
import { brand } from "@/config/brand";
import { formatDay, formatMoney } from "@/modules/accommodations";
import { signOutGuest } from "./actions";
import { GuestAuth } from "./forms";
import { PasswordForm, ProfileForm } from "./profile-forms";
import { safePath } from "./schemas";
import { getGuest, getMyBooking, listMyBookings, type MyBooking } from "./session";

type Search = Promise<{ next?: string }>;

const LONG = { day: "numeric", month: "long", year: "numeric" } as const;

function siteUrl(subdomain: string): string {
  const local = brand.rootDomain.endsWith("localhost");
  return `${local ? "http" : "https"}://${subdomain}.${brand.rootDomain}`;
}

function nightsBetween(checkIn: string, checkOut: string): number {
  return Math.round((Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) / 86_400_000);
}

/** Sign-in and sign-up of the guest panel (host cuenta.*). */
export async function GuestAuthScreen({ searchParams, initial }: { searchParams: Search; initial: "register" | "login" }) {
  const t = await getTranslations("guest.auth");
  const next = safePath((await searchParams).next);
  if (await getGuest()) redirect(next);
  return (
    <AuthShell title={t("title")}>
      <GuestAuth next={next} skin="panel" initial={initial} />
    </AuthShell>
  );
}

/** Frame of the signed-in guest panel: a small menu and the page. */
export async function GuestPanelLayout({ children }: { children: ReactNode }) {
  const guest = await getGuest();
  if (!guest) redirect("/auth/login");
  const t = await getTranslations("guest.nav");
  const items: NavItem[] = [
    { href: "/", label: t("bookings"), icon: "bookings" },
    { href: "/datos", label: t("profile"), icon: "users" },
    { href: "/ayuda", label: t("help"), icon: "site" },
  ];
  return (
    <div className="flex min-h-screen flex-wrap gap-4 p-3 md:p-4">
      <nav aria-label={t("menu")} className="glass-dark flex flex-1 basis-44 flex-col gap-0.5 rounded-[28px] px-4 py-6 md:max-w-60">
        <Logo className="px-4 pb-6 text-white" />
        <NavLinks items={items} />
        <form action={signOutGuest} className="mt-auto pt-6">
          <button type="submit" className="flex min-h-11 w-full cursor-pointer items-center rounded-full px-4 text-[15px] text-white/75 hover:bg-white/10">
            {t("signOut")}
          </button>
        </form>
      </nav>
      <main className="min-w-0 flex-[999_1_28rem] px-3 py-6 md:px-8">{children}</main>
    </div>
  );
}

function StatusBadge({ status, label }: { status: MyBooking["status"]; label: string }) {
  const tone = status === "confirmed" || status === "checked_in" ? "text-success" : status === "pending_payment" ? "text-accent" : "text-muted";
  return <span className={`glass-soft inline-flex rounded-full px-3 py-1 text-[13px] font-medium ${tone}`}>{label}</span>;
}

/** "My bookings": every booking of the guest, in any property. */
export async function GuestBookingsScreen() {
  const t = await getTranslations("guest.panel");
  const bookings = await listMyBookings();
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-semibold tracking-tight">{t("bookings.title")}</h1>
        <p className="text-[15px] text-muted">{t("bookings.intro")}</p>
      </header>
      {bookings.length === 0 ? (
        <div className="glass-soft rounded-panel p-6"><p className="font-medium">{t("bookings.empty")}</p></div>
      ) : (
        <ul className="flex flex-col gap-3">
          {bookings.map((b) => (
            <li key={b.id}>
              <Link href={`/reservas/${b.id}`} className="glass-soft flex flex-col gap-2 rounded-panel p-5 hover:bg-glass-hover">
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-lg font-semibold">{b.property_name}</span>
                  <StatusBadge status={b.status} label={t(`status.${b.status}`)} />
                </span>
                <span className="text-[15px]">{b.unit_type_name}</span>
                <span className="text-[15px] text-muted">{t("bookings.dates", { checkIn: formatDay(b.check_in, LONG), checkOut: formatDay(b.check_out, LONG) })}</span>
                <span className="flex flex-wrap items-center justify-between gap-2 text-[14px] text-muted">
                  <span>{t("bookings.code", { code: b.code })}</span>
                  <span>{t("bookings.paid", { paid: formatMoney(b.paid_minor, b.currency), total: formatMoney(b.total_minor, b.currency) })}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-6 gap-y-1 py-2">
      <dt className="text-muted">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

/** Full detail of one booking: code, stay, payment and how to arrive. Only the guest's own bookings load. */
export async function GuestBookingScreen({ params }: { params: Promise<{ id: string }> }) {
  const t = await getTranslations("guest.panel");
  const { id } = await params;
  const b = await getMyBooking(id);
  if (!b) notFound();
  const balance = Math.max(0, b.total_minor - b.paid_minor);
  const money = (minor: number) => formatMoney(minor, b.currency);
  const deadline = b.hold_expires_at
    ? new Intl.DateTimeFormat("es-AR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: b.timezone }).format(new Date(b.hold_expires_at)) + " hs"
    : null;
  const whatsappText = t("booking.whatsappMessage", { code: b.code, property: b.property_name });

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link href="/" className="flex min-h-11 items-center text-[15px] text-accent underline">{t("booking.back")}</Link>
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-[28px] font-semibold tracking-tight">{b.property_name}</h1>
          <StatusBadge status={b.status} label={t(`status.${b.status}`)} />
        </div>
        <div className="glass-soft flex flex-col gap-1 rounded-panel p-5">
          <p className="text-[13px] text-muted">{t("booking.code")}</p>
          <p className="text-3xl font-semibold tracking-widest">{b.code}</p>
          <p className="text-[14px] text-muted">{t("booking.codeHint")}</p>
        </div>
      </header>

      <section aria-labelledby="estadia" className="glass-soft flex flex-col gap-2 rounded-panel p-5">
        <h2 id="estadia" className="text-lg font-semibold">{t("booking.stay")}</h2>
        <dl className="divide-y divide-black/5 text-[15px]">
          <Row label={t("booking.unit")}>{b.unit_type_name}</Row>
          <Row label={t("booking.checkIn")}>{formatDay(b.check_in, LONG)}</Row>
          <Row label={t("booking.checkOut")}>{formatDay(b.check_out, LONG)} · {t("booking.nights", { n: nightsBetween(b.check_in, b.check_out) })}</Row>
          <Row label={t("booking.guests")}>{b.guests}</Row>
        </dl>
      </section>

      <section aria-labelledby="pago" className="glass-soft flex flex-col gap-2 rounded-panel p-5">
        <h2 id="pago" className="text-lg font-semibold">{t("booking.payment")}</h2>
        <dl className="divide-y divide-black/5 text-[15px]">
          <Row label={t("booking.total")}>{money(b.total_minor)}</Row>
          <Row label={t("booking.paid")}>{money(b.paid_minor)}</Row>
          {b.status !== "cancelled" && b.status !== "expired" ? <Row label={t("booking.balance")}>{money(balance)}</Row> : null}
          {b.pay_method ? <Row label={t("booking.method")}>{t(`booking.methods.${b.pay_method}`)}</Row> : null}
        </dl>
        {deadline ? <p className="text-[14px] text-accent">{t("booking.holdUntil", { when: deadline })}</p> : null}
        {b.nights.length > 0 ? (
          <details className="pt-2">
            <summary className="min-h-11 cursor-pointer text-[15px] text-accent underline">{t("booking.perNight")}</summary>
            <ul className="flex flex-col gap-1 pt-2 text-[14px]">
              {b.nights.map((n) => (
                <li key={n.night} className="flex justify-between gap-4"><span>{formatDay(n.night, LONG)}</span><span>{money(n.price_minor)}</span></li>
              ))}
            </ul>
          </details>
        ) : null}
      </section>

      <section aria-labelledby="llegar" className="glass-soft flex flex-col gap-3 rounded-panel p-5">
        <h2 id="llegar" className="text-lg font-semibold">{t("booking.arrive")}</h2>
        {b.address ? (
          <>
            <p className="text-[15px]"><span className="text-muted">{t("booking.address")}: </span>{b.address}</p>
            <div><a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${b.property_name} ${b.address}`)}`} target="_blank" rel="noopener noreferrer" className="text-[15px] text-accent underline">{t("booking.map")}</a></div>
          </>
        ) : null}
        <div className="flex flex-wrap gap-3">
          {b.whatsapp ? <a href={`https://wa.me/${b.whatsapp}?text=${encodeURIComponent(whatsappText)}`} target="_blank" rel="noopener noreferrer" className={buttonClass("primary")}>{t("booking.whatsapp")}</a> : null}
          {b.subdomain ? <a href={siteUrl(b.subdomain)} className={buttonClass("secondary")}>{t("booking.site")}</a> : null}
        </div>
      </section>
    </div>
  );
}

export async function GuestProfileScreen() {
  const guest = await getGuest();
  if (!guest) redirect("/auth/login");
  const t = await getTranslations("guest.panel.profile");
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1>
      <section aria-labelledby="personales" className="flex flex-col gap-4">
        <h2 id="personales" className="text-lg font-semibold">{t("personal")}</h2>
        <ProfileForm firstName={guest.firstName} lastName={guest.lastName} phone={guest.phone} email={guest.email} />
      </section>
      <section aria-labelledby="clave" className="flex flex-col gap-4">
        <h2 id="clave" className="text-lg font-semibold">{t("password")}</h2>
        <PasswordForm />
      </section>
    </div>
  );
}

/** Help: general questions go to Lagunear support; a booking problem goes to the property with its code. */
export async function GuestHelpScreen() {
  const t = await getTranslations("guest.panel");
  const bookings = await listMyBookings();
  const details = await Promise.all(bookings.slice(0, 20).map((b) => getMyBooking(b.id)));
  const support = brand.support.whatsapp;
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-semibold tracking-tight">{t("help.title")}</h1>
      </header>
      {support ? (
        <section aria-labelledby="general" className="glass-soft flex flex-col gap-3 rounded-panel p-5">
          <h2 id="general" className="text-lg font-semibold">{t("help.generalTitle")}</h2>
          <p className="text-[15px] text-muted">{t("help.generalIntro")}</p>
          <div>
            <a href={`https://wa.me/${support}?text=${encodeURIComponent(t("help.generalMessage"))}`} target="_blank" rel="noopener noreferrer" className={buttonClass("primary")}>{t("help.whatsappSupport")}</a>
          </div>
        </section>
      ) : null}
      <section aria-labelledby="reserva" className="flex flex-col gap-3">
        <h2 id="reserva" className="text-lg font-semibold">{t("help.bookingTitle")}</h2>
        <p className="text-[15px] text-muted">{t("help.intro")}</p>
        {details.length === 0 ? (
          <div className="glass-soft rounded-panel p-6"><p className="font-medium">{t("help.empty")}</p></div>
        ) : (
          <ul className="flex flex-col gap-3">
            {details.filter((d) => d !== null).map((d) => (
              <li key={d.id} className="glass-soft flex flex-col gap-3 rounded-panel p-5">
                <p className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-lg font-semibold">{d.property_name}</span>
                  <span className="text-[14px] text-muted">{t("bookings.code", { code: d.code })}</span>
                </p>
                <div className="flex flex-wrap gap-3">
                  {d.whatsapp ? (
                    <a href={`https://wa.me/${d.whatsapp}?text=${encodeURIComponent(t("booking.whatsappMessage", { code: d.code, property: d.property_name }))}`} target="_blank" rel="noopener noreferrer" className={buttonClass("primary")}>{t("help.whatsapp")}</a>
                  ) : <p className="text-[14px] text-muted">{t("help.noContact")}</p>}
                  {d.subdomain ? <a href={siteUrl(d.subdomain)} className={buttonClass("secondary")}>{t("help.site")}</a> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
