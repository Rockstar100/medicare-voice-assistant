import { NextRequest, NextResponse } from "next/server";
import { hasPermission, isRole, type Permission, type Role } from "./roles";
import { AUTH_COOKIE, readSessionToken, type SessionClaims } from "./session";
import { findUserById } from "./users";

export type Session = SessionClaims;

function testBypass(request: NextRequest): Session | null {
  if (process.env.VITEST !== "true" || process.env.NODE_ENV === "production") return null;
  if (request.headers.get("x-test-auth") === "none") return null;
  const requested = request.headers.get("x-test-role") || "patient";
  if (!isRole(requested)) return null;
  const match = {
    patient: "usr_patient",
    receptionist: "usr_desk",
    admin: "usr_admin",
  }[requested];
  const user = findUserById(match);
  if (!user) return null;
  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    exp: Date.now() + 60_000,
  };
}

export function getRequestSession(request: NextRequest): Session | null {
  const token = request.cookies.get(AUTH_COOKIE)?.value;
  const claims = readSessionToken(token);
  if (!claims) return testBypass(request);
  const user = findUserById(claims.userId);
  if (!user) return null;
  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    exp: claims.exp,
  };
}

export function requirePermission(
  request: NextRequest,
  permission: Permission
): Session | NextResponse {
  const session = getRequestSession(request);
  if (!session) {
    return NextResponse.json({ error: "Sign in to continue" }, { status: 401 });
  }
  if (!hasPermission(session.role, permission)) {
    return NextResponse.json({ error: "You do not have access to this" }, { status: 403 });
  }
  return session;
}

export function isSession(value: Session | NextResponse): value is Session {
  return !(value instanceof NextResponse);
}

export function roleFromToken(token: string | undefined): Role | null {
  return readSessionToken(token)?.role ?? null;
}
