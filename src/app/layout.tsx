import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
import localFont from "next/font/local";
import { cookies } from "next/headers";
import { brand } from "@/config/brand";
import { THEME_COOKIE, parseTheme } from "@/lib/theme/theme";
import "./globals.css";

// Arimo: free (OFL), metric-compatible with Helvetica. Helvetica Neue wins when the device has it.
const arimo = localFont({
  src: "../fonts/Arimo-Variable.woff2",
  variable: "--font-arimo",
  weight: "400 700",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: brand.name, template: `%s · ${brand.name}` },
};

// Every screen depends on the signed-in session, so none has a static shell to validate.
export const instant = false;

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const locale = await getLocale();
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html
      lang={locale}
      data-theme={theme === "auto" ? undefined : theme}
      className={`${arimo.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
