import { getRequestConfig } from "next-intl/server";
import { defaultLocale, defaultTimeZone } from "@/config/i18n";

// No locale in the URL yet: the panel runs in the default locale. Public sites
// will resolve their locale from the property once Phase 5 adds them.
export default getRequestConfig(async () => {
  const locale = defaultLocale;
  return {
    locale,
    timeZone: defaultTimeZone,
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});
