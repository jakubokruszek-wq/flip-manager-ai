import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { safeReturnTo } from "@/features/auth/return-to";
import { hardenedAuthCookieOptions } from "@/lib/supabase/auth-server";

const PUBLIC_PATHS = new Set(["/login", "/auth/callback", "/api/build-info", "/android", "/api/android/flip-watcher-0.5.87.apk", "/api/android/flip-watcher-0.5.88.apk", "/api/android/flip-watcher-0.5.89.apk", "/api/android/flip-watcher-0.5.90.apk", "/api/android/flip-watcher-0.5.91.apk", "/api/android/flip-watcher-0.5.92.apk", "/api/android/flip-watcher-0.5.93.apk", "/api/android/flip-watcher-0.5.94.apk", "/api/android/flip-watcher-0.5.95.apk", "/api/android/flip-watcher-0.5.96.apk", "/api/android/flip-watcher-0.5.97.apk", "/api/android/flip-watcher-0.5.98.apk", "/api/android/flip-watcher-0.5.99.apk", "/api/android/flip-watcher-0.5.100.apk", "/api/android/flip-watcher-0.5.101.apk", "/api/android/flip-watcher-0.5.102.apk", "/api/android/flip-watcher-0.5.103.apk", "/api/android/flip-watcher-0.5.104.apk", "/api/android/flip-watcher-0.5.105.apk", "/api/android/flip-watcher-0.5.105.zip", "/api/android/flip-watcher-0.5.120.apk", "/api/android/flip-watcher-0.5.120.zip", "/api/android/flip-watcher-0.5.121.apk", "/api/android/flip-watcher-0.5.121.zip", "/api/android/flip-watcher-0.5.122.apk", "/api/android/flip-watcher-0.5.122.zip", "/api/android/flip-watcher-0.5.123.apk", "/api/android/flip-watcher-0.5.123.zip", "/api/android/flip-watcher-0.5.124.apk", "/api/android/flip-watcher-0.5.124.zip", "/api/android/flip-watcher-0.5.125.apk", "/api/android/flip-watcher-0.5.125.zip", "/api/android/flip-watcher-0.5.126.apk", "/api/android/flip-watcher-0.5.126.zip", "/api/android/flip-watcher-0.5.127.apk", "/api/android/flip-watcher-0.5.127.zip", "/api/android/flip-watcher-0.5.128.apk", "/api/android/flip-watcher-0.5.128.zip", "/api/android/flip-watcher-0.5.129.apk", "/api/android/flip-watcher-0.5.129.zip", "/api/android/flip-watcher-0.5.130.apk", "/api/android/flip-watcher-0.5.130.zip", "/api/android/flip-watcher-0.5.131.apk", "/api/android/flip-watcher-0.5.131.zip", "/api/android/flip-watcher-0.5.133.apk", "/api/android/flip-watcher-0.5.133.zip", "/api/android/flip-watcher-0.5.134.apk", "/api/android/flip-watcher-0.5.134.zip", "/api/android/flip-watcher-0.5.137.apk", "/api/android/flip-watcher-0.5.137.zip", "/api/android/flip-watcher-0.5.138.apk", "/api/android/flip-watcher-0.5.138.zip", "/api/android/flip-watcher-0.5.139.apk", "/api/android/flip-watcher-0.5.139.zip", "/api/android/flip-watcher-0.5.140.apk", "/api/android/flip-watcher-0.5.140.zip", "/api/android/flip-watcher-0.5.141.apk", "/api/android/flip-watcher-0.5.141.zip", "/api/android/flip-watcher-0.5.142.apk", "/api/android/flip-watcher-0.5.142.zip", "/api/android/flip-watcher-0.5.143.apk", "/api/android/flip-watcher-0.5.143.zip", "/api/android/flip-watcher-0.5.162.zip", "/api/android/flip-watcher-0.5.163.zip", "/api/android/flip-watcher-0.5.164.zip", "/api/android/flip-watcher-0.5.165.zip", "/api/android/flip-watcher-0.5.167.zip", "/api/android/flip-watcher-0.5.168.zip"]);
const MACHINE_API_PREFIXES = ["/api/collector/", "/api/facebook-worker/", "/api/olx-worker/", "/api/jobs/"];

function isMachinePath(pathname: string): boolean {
  return pathname === "/api/sms/webhook" || MACHINE_API_PREFIXES.some((prefix) => pathname.startsWith(prefix)) || pathname === "/api/facebook-watcher/orphans" || pathname === "/api/facebook-watcher/groups/discover";
}

export async function refreshOperatorSession(request: NextRequest): Promise<NextResponse> {
  let response = NextResponse.next({ request });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const pathname = request.nextUrl.pathname;

  if (!url || !publishableKey) {
    if (PUBLIC_PATHS.has(pathname) || isMachinePath(pathname)) return response;
    return NextResponse.json({ ok: false, code: "AUTH_CONFIGURATION_MISSING" }, { status: 503 });
  }

  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, hardenedAuthCookieOptions(options));
        response.headers.set("Cache-Control", "private, no-cache, no-store, must-revalidate, max-age=0");
      },
    },
  });

  // getUser() always makes a network round-trip to Supabase Auth to verify
  // the token server-side (unlike getSession(), which would trust cookies
  // alone). A transient failure of that round-trip (timeout, DNS blip,
  // Supabase outage) must never leave `operator` in an undefined state --
  // treating it as "no session" here is what keeps every downstream branch
  // (page redirect vs API 401) deterministic instead of depending on
  // whatever the framework happens to do with an unhandled rejection.
  const { data, error } = await supabase.auth.getUser().catch(
    (caught: unknown) => ({ data: { user: null }, error: caught }) as Awaited<ReturnType<typeof supabase.auth.getUser>>,
  );
  const operator = !error && data.user?.app_metadata?.role === "operator";
  if (PUBLIC_PATHS.has(pathname) || isMachinePath(pathname)) {
    if (pathname === "/login" && operator) {
      return NextResponse.redirect(new URL(safeReturnTo(request.nextUrl.searchParams.get("returnTo")), request.url));
    }
    return response;
  }

  if (!operator) {
    if (pathname.startsWith("/api/")) {
      const missing = Boolean(error || !data.user);
      return NextResponse.json({ ok: false, code: missing ? "OPERATOR_SESSION_REQUIRED" : "OPERATOR_ROLE_REQUIRED" }, { status: missing ? 401 : 403 });
    }
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("returnTo", `${pathname}${request.nextUrl.search}`);
    return NextResponse.redirect(loginUrl);
  }
  return response;
}
