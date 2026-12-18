import { NextRequest, NextResponse } from "next/server";
import { isSession, requirePermission } from "@/lib/auth/guard";
import { AUTH_COOKIE, authCookieOptions, createSessionToken } from "@/lib/auth/session";
import { listAccounts, updateAccountRole } from "@/lib/auth/accounts";
import { getDatabase } from "@/lib/db/client";
import { prepareDatabase } from "@/lib/db/migrate";
import { checkRateLimit, tooManyRequests } from "@/lib/rate-limit";

export async function GET(request: NextRequest) {
  const limit = checkRateLimit(request, { name: "users-list", limit: 30, windowMs: 60_000 });
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

  const auth = requirePermission(request, "manageUsers");
  if (!isSession(auth)) return auth;
  const db = await getDatabase();
  if (!db) return NextResponse.json({ users: [] });
  await prepareDatabase(db);
  return NextResponse.json({ users: await listAccounts(db) });
}

export async function PATCH(request: NextRequest) {
  const limit = checkRateLimit(request, { name: "users-update", limit: 20, windowMs: 60_000 });
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

  const auth = requirePermission(request, "manageUsers");
  if (!isSession(auth)) return auth;

  let body: { userId?: unknown; role?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "User and role are required" }, { status: 400 });
  }

  if (typeof body.userId !== "string" || typeof body.role !== "string") {
    return NextResponse.json({ error: "User and role are required" }, { status: 400 });
  }

  const db = await getDatabase();
  if (!db) return NextResponse.json({ error: "The clinic database is not set up" }, { status: 503 });
  await prepareDatabase(db);
  const updated = await updateAccountRole(db, body.userId, body.role);
  if ("error" in updated) {
    return NextResponse.json({ error: updated.error }, { status: 400 });
  }

  const response = NextResponse.json({ user: updated });
  if (updated.id === auth.userId) {
    response.cookies.set(
      AUTH_COOKIE,
      createSessionToken({
        userId: updated.id,
        email: updated.email,
        name: updated.name,
        role: updated.role,
      }),
      authCookieOptions()
    );
  }
  return response;
}
