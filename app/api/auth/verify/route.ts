import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, tooManyRequests } from "@/lib/rate-limit";
import { verifyEmailCode } from "@/lib/auth/accounts";
import { startSession } from "@/lib/auth/start-session";
import { getDatabase } from "@/lib/db/client";
import { prepareDatabase } from "@/lib/db/migrate";

export async function POST(request: NextRequest) {
  const limit = checkRateLimit(request, { name: "verify", limit: 10, windowMs: 60_000 });
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

  let body: { email?: unknown; code?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Email and code are required" }, { status: 400 });
  }
  if (typeof body.email !== "string" || typeof body.code !== "string" || !body.code.trim()) {
    return NextResponse.json({ error: "Email and code are required" }, { status: 400 });
  }

  const db = await getDatabase();
  if (!db) return NextResponse.json({ error: "Accounts need the clinic database, which is not set up" }, { status: 503 });
  await prepareDatabase(db);

  const result = await verifyEmailCode(db, body.email, body.code);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return startSession(result.user);
}
