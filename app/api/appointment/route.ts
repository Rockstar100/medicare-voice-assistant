import { NextRequest, NextResponse } from "next/server";
import { handlePatientMessage } from "@/lib/booking/service";
import type { Draft } from "@/lib/booking/interpret";
import { getDatabase } from "@/lib/db/client";
import { prepareDatabase } from "@/lib/db/migrate";
import { limit, originAllowed, readCookie, SESSION_COOKIE } from "@/lib/http";
import { listOpenings } from "@/lib/booking/schedule";
import { isSession, requirePermission } from "@/lib/auth/guard";
import { logError } from "@/lib/security/redact";

async function databaseOrNull() {
  const database = await getDatabase();
  if (!database) return null;
  await prepareDatabase(database);
  return database;
}

export async function GET(request: NextRequest) {
  const auth = requirePermission(request, "book");
  if (!isSession(auth)) return auth;

  const blocked = limit(request, { name: "appointment-list", limit: 60, windowMs: 60_000 });
  if (blocked) return blocked;
  const database = await databaseOrNull();
  if (!database) {
    return NextResponse.json({ error: "Scheduling storage is not configured.", persistence: "not_configured" }, { status: 503 });
  }
  const slots = await listOpenings(database, new Date(), 24);
  return NextResponse.json({
    persistence: "postgres",
    availableSlots: slots.map((slot) => ({ date: slot.date, time: slot.time, doctor: slot.doctorName })),
  });
}

export async function POST(request: NextRequest) {
  const auth = requirePermission(request, "book");
  if (!isSession(auth)) return auth;

  const blocked = limit(request, { name: "appointment", limit: 10, windowMs: 60_000 });
  if (blocked) return blocked;
  if (!originAllowed(request)) return NextResponse.json({ error: "Unexpected origin" }, { status: 403 });
  const database = await databaseOrNull();
  if (!database) {
    return NextResponse.json({ error: "Scheduling storage is not configured.", persistence: "not_configured" }, { status: 503 });
  }
  const sessionId = readCookie(request, SESSION_COOKIE);
  if (!sessionId) return NextResponse.json({ error: "Start a conversation before booking." }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const rows = await database.query<{ state: Draft | string }>(`SELECT state FROM booking_drafts WHERE session_id = $1`, [sessionId]);
  const state = rows[0]?.state;
  const draft: Draft | null = !state ? null : typeof state === "string" ? JSON.parse(state) : state;
  const proposal = draft?.proposal;
  if (!proposal || proposal.id !== body.proposalId || proposal.revision !== body.revision || proposal.phase !== "ready") {
    return NextResponse.json({ error: "Confirm the latest offer from this conversation." }, { status: 409 });
  }

  try {
    const result = await handlePatientMessage(database, {
      sessionId,
      message: "yes",
      idempotencyKey: request.headers.get("idempotency-key"),
      bookedBy: auth.userId,
    });
    return NextResponse.json(result, { status: result.card?.status === "booked" ? 200 : 409 });
  } catch (error) {
    logError("appointment", error);
    return NextResponse.json({ error: "Failed to book appointment" }, { status: 500 });
  }
}
