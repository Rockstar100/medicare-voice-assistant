import { NextRequest, NextResponse } from "next/server";
import { getDatabase } from "@/lib/db/client";
import { prepareDatabase } from "@/lib/db/migrate";
import { limit, originAllowed } from "@/lib/http";

const ALLOWED = new Set([
  "voice_latency_ms",
  "tool_latency_ms",
  "interrupted_turns",
  "dropped_input",
  "booking_completed",
  "booking_conflict",
  "handoff_created",
  "provider_failure",
]);

export async function POST(request: NextRequest) {
  const blocked = limit(request, { name: "metrics", limit: 60, windowMs: 60_000 });
  if (blocked) return blocked;
  if (!originAllowed(request)) return NextResponse.json({ error: "Unexpected origin" }, { status: 403 });
  const body = await request.json().catch(() => ({}));
  if (!ALLOWED.has(body.name) || typeof body.value !== "number" || body.value < 0 || body.value > 120_000) {
    return NextResponse.json({ error: "Metric not accepted." }, { status: 400 });
  }
  const database = await getDatabase();
  if (!database) return NextResponse.json({ stored: false });
  await prepareDatabase(database);
  await database.query(`INSERT INTO metrics (name, value, created_at) VALUES ($1, $2, NOW())`, [body.name, body.value]);
  return NextResponse.json({ stored: true });
}
