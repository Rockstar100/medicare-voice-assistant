import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, tooManyRequests } from "@/lib/rate-limit";
import { registerAccount } from "@/lib/auth/accounts";
import { getDatabase } from "@/lib/db/client";
import { prepareDatabase } from "@/lib/db/migrate";

export async function POST(request: NextRequest) {
  const limit = checkRateLimit(request, { name: "register", limit: 5, windowMs: 60_000 });
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

  let body: { email?: unknown; name?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Name, email and password are required" }, { status: 400 });
  }
  if (typeof body.email !== "string" || typeof body.name !== "string" || typeof body.password !== "string") {
    return NextResponse.json({ error: "Name, email and password are required" }, { status: 400 });
  }

  const db = await getDatabase();
  if (!db) return NextResponse.json({ error: "Accounts need the clinic database, which is not set up" }, { status: 503 });
  await prepareDatabase(db);

  const result = await registerAccount(db, { email: body.email, name: body.name, password: body.password });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ sent: true });
}
