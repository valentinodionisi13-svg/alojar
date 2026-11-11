import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { isAuthPath, routeRequest } from "@/lib/hosts";

const notFound = () => new NextResponse(null, { status: 404 });

/**
 * 1. Resolves the area from the Host header (admin, app, property site).
 * 2. Rewrites to that area's internal prefix; unknown hosts get a 404.
 * 3. On the two authenticated hosts, refreshes the session and gates access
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
  if (area !== "admin" && area !== "app") return response;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !supabaseKey) return notFound();

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet) => {
        for (const { name, value, options } of cookiesToSet) {
          // Host-only cookies: never visible to property sites on sibling subdomains.
          response.cookies.set(name, value, { ...options, domain: undefined, httpOnly: true, secure: true, sameSite: "lax", path: "/" });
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

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
