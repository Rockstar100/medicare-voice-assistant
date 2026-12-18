import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, tooManyRequests } from "@/lib/rate-limit";
import { signIn } from "@/lib/auth/accounts";
import { startSession } from "@/lib/auth/start-session";
import { getDatabase } from "@/lib/db/client";
import { prepareDatabase } from "@/lib/db/migrate";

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

  const db = await getDatabase();
  if (!db) return NextResponse.json({ error: "Sign-in needs the clinic database, which is not set up" }, { status: 503 });
  await prepareDatabase(db);

  const result = await signIn(db, email, password);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, needsCode: result.needsCode ?? false },
      { status: result.needsCode ? 403 : 401 }
    );
  }
  return startSession(result.user);
}
