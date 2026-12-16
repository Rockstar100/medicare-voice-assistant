import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, tooManyRequests } from "@/lib/rate-limit";
import { authenticate } from "@/lib/auth/users";
import { AUTH_COOKIE, authCookieOptions, createSessionToken } from "@/lib/auth/session";

export async function POST(request: NextRequest) {
  const limit = checkRateLimit(request, { name: "login", limit: 10, windowMs: 60_000 });
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

  let body: { email?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Email and password are required" }, { status: 400 });
  }

  const email = typeof body.email === "string" ? body.email : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password) {
    return NextResponse.json({ error: "Email and password are required" }, { status: 400 });
  }

  const user = authenticate(email, password);
  if (!user) {
    return NextResponse.json({ error: "Email or password is incorrect" }, { status: 401 });
  }

  const response = NextResponse.json({ user });
  response.cookies.set(
    AUTH_COOKIE,
    createSessionToken({
      userId: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    }),
    authCookieOptions()
  );
  return response;
}
