import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { isAuthPath, isWebhookPath, routeRequest } from "@/lib/hosts";
import { GUEST_COOKIE_NAME, guestSessionCookieOptions, sessionCookieOptions } from "@/lib/supabase/cookies";

const notFound = () => new NextResponse(null, { status: 404 });

/**
 * 1. Resolves the area from the Host header (admin, app, property site).
 * 2. Rewrites to that area's internal prefix; unknown hosts get a 404.
 * 3. On the guest host (and on a property site's booking page) refreshes the guest session, which has a cookie
 *    of its own (ADR 0024). The guest host sends anyone without a session to the sign-in screen.
 * 4. On the two authenticated hosts, refreshes the session and gates access
 *    BEFORE any rendering starts, so a refusal is a real 404 / redirect.
 *    Pages and the database check again (defense in depth).
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const decision = routeRequest(request.headers.get("host"), pathname);
  if (decision.action === "not_found") return notFound();

  let response: NextResponse;
  if (decision.action === "rewrite") {
    const url = request.nextUrl.clone();
    url.pathname = decision.pathname || "/";
    response = NextResponse.rewrite(url);
  } else {
    response = NextResponse.next();
  }

  const area = decision.target.kind;
  if (area === "account" || (area === "site" && pathname.startsWith("/reservar"))) {
    return guestSession(request, response, area === "account");
  }
  if (area !== "admin" && area !== "app") return response;
  if (area === "app" && isWebhookPath(pathname)) return response;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !supabaseKey) return notFound();

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet) => {
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, sessionCookieOptions(options));
        }
      },
    },
  });

  // Validates and, when needed, refreshes the token.
  const { data: { user } } = await supabase.auth.getUser();
  if (isAuthPath(pathname)) {
    // MFA only makes sense for a signed-in person: send everyone else to sign-in
    // with a real redirect (a redirect inside the page would stream a 200 first).
    if (pathname === "/auth/mfa" && !user) {
      const login = request.nextUrl.clone();
      login.pathname = "/auth/login";
      return NextResponse.redirect(login);
    }
    return response;
  }

  if (area === "admin") {
    // The platform area does not reveal that it exists: anything short of the
    // MFA-verified owner is a 404.
    if (!user) return notFound();
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.currentLevel !== "aal2") return notFound();
    const { data: owner } = await supabase.from("platform_owner").select("user_id").maybeSingle();
    if (!owner || owner.user_id !== user.id) return notFound();
    return response;
  }

  if (!user) {
    const login = request.nextUrl.clone();
    login.pathname = "/auth/login";
    login.search = "";
    return NextResponse.redirect(login);
  }
  return response;
}

/** Refreshes the guest session cookie. Only called when there is a guest cookie, so anonymous visits cost nothing. */
async function guestSession(request: NextRequest, response: NextResponse, gated: boolean) {
  const { pathname } = request.nextUrl;
  const hasSession = request.cookies.getAll().some((c) => c.name.startsWith(GUEST_COOKIE_NAME));
  const toLogin = () => {
    const login = request.nextUrl.clone();
    login.pathname = "/auth/login";
    login.search = "";
    return NextResponse.redirect(login);
  };
  if (!hasSession) return gated && !isAuthPath(pathname) ? toLogin() : response;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !supabaseKey) return notFound();
  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookieOptions: { name: GUEST_COOKIE_NAME },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet) => {
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, guestSessionCookieOptions(options));
        }
      },
    },
  });
  const { data: { user } } = await supabase.auth.getUser();
  if (gated && !user && !isAuthPath(pathname)) return toLogin();
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
