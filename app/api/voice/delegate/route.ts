import { NextRequest, NextResponse } from "next/server";
import { getDatabase } from "@/lib/db/client";
import { prepareDatabase } from "@/lib/db/migrate";
import { limit, originAllowed, readCookie, SESSION_COOKIE } from "@/lib/http";
import { commentaryEvent } from "@/lib/voice/live-events";
import type { Draft } from "@/lib/booking/interpret";

export async function POST(request: NextRequest) {
  const blocked = limit(request, { name: "voice-delegate", limit: 30, windowMs: 60_000 });
  if (blocked) return blocked;
  if (!originAllowed(request)) return NextResponse.json({ error: "Unexpected origin" }, { status: 403 });
  const sessionId = readCookie(request, SESSION_COOKIE);
  const database = await getDatabase();
  if (!sessionId || !database) {
    return NextResponse.json({ error: "No server session.", commentary: null }, { status: 401 });
  }
  await prepareDatabase(database);
  const body = await request.json().catch(() => ({}));
  const delegationId = typeof body.delegationId === "string" ? body.delegationId : "";
  if (!delegationId) return NextResponse.json({ error: "A delegation id is required." }, { status: 400 });

  const lines = await database.query<{ content: string }>(
    `SELECT content FROM transcripts WHERE session_id = $1 AND role = 'assistant' ORDER BY id DESC LIMIT 1`,
    [sessionId]
  );
  const drafts = await database.query<{ state: Draft | string }>(`SELECT state FROM booking_drafts WHERE session_id = $1`, [
    sessionId,
  ]);
  const state = drafts[0]?.state;
  const draft: Draft | null = !state ? null : typeof state === "string" ? JSON.parse(state) : state;
  const commentary = lines[0]?.content ?? null;
  return NextResponse.json({
    delegationId,
    commentary,
    event: commentary ? commentaryEvent(delegationId, commentary, `result_${delegationId.slice(0, 12)}`) : null,
    card: draft?.proposal
      ? { kind: "proposal", id: draft.proposal.id, status: draft.proposal.phase }
      : null,
  });
}
