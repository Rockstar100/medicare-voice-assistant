import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { hasPermission } from "@/lib/auth/roles";
import { AUTH_COOKIE, readSessionToken } from "@/lib/auth/session";

function isPublic(pathname: string): boolean {
  return (
    pathname === "/login" ||
    pathname === "/api/auth/login" ||
    pathname === "/api/auth/register" ||
    pathname === "/api/auth/verify" ||
    pathname === "/api/health" ||
    pathname === "/api/warmup" ||
    pathname === "/api/jobs/notifications" ||
    pathname === "/api/siwc/start" ||
    pathname === "/api/siwc/status" ||
    pathname === "/api/siwc/callback"
  );
}

function safeNext(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/";
  return value;
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/_next")) return NextResponse.next();
  if (isPublic(pathname)) return NextResponse.next();

  const session = readSessionToken(request.cookies.get(AUTH_COOKIE)?.value);
  if (!session) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Sign in to continue" }, { status: 401 });
    }
    const login = new URL("/login", request.url);
    login.searchParams.set("next", safeNext(pathname));
    return NextResponse.redirect(login);
  }

  if (pathname === "/desk" && !hasPermission(session.role, "viewAllBookings")) {
    return NextResponse.redirect(new URL("/", request.url));
  }
  if (
    (pathname === "/admin" ||
      pathname === "/people" ||
      pathname.startsWith("/api/admin") ||
      pathname.startsWith("/api/users")) &&
    !hasPermission(session.role, "manageUsers")
  ) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "You do not have access to this" }, { status: 403 });
    }
    return NextResponse.redirect(new URL("/", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
