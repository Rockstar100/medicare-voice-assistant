import { NextResponse } from "next/server";
import type { PublicUser } from "./accounts";
import { AUTH_COOKIE, authCookieOptions, createSessionToken } from "./session";

/** Answers a sign-in with the user and the signed cookie. */
export function startSession(user: PublicUser): NextResponse {
  const response = NextResponse.json({ user });
  response.cookies.set(
    AUTH_COOKIE,
    createSessionToken({ userId: user.id, email: user.email, name: user.name, role: user.role }),
    authCookieOptions()
  );
  return response;
}
