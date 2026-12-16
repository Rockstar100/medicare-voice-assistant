import { NextRequest, NextResponse } from "next/server";
import { getRequestSession } from "@/lib/auth/guard";
import { hasPermission } from "@/lib/auth/roles";
import { AUTH_COOKIE, authCookieOptions, createSessionToken } from "@/lib/auth/session";

export async function GET(request: NextRequest) {
  const session = getRequestSession(request);
  if (!session) {
    return NextResponse.json({ error: "Sign in to continue" }, { status: 401 });
  }

  const response = NextResponse.json({
    user: {
      id: session.userId,
      email: session.email,
      name: session.name,
      role: session.role,
    },
    permissions: {
      viewAllBookings: hasPermission(session.role, "viewAllBookings"),
      manageUsers: hasPermission(session.role, "manageUsers"),
    },
  });
  response.cookies.set(
    AUTH_COOKIE,
    createSessionToken({
      userId: session.userId,
      email: session.email,
      name: session.name,
      role: session.role,
    }),
    authCookieOptions()
  );
  return response;
}
