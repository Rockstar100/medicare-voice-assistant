import { NextRequest, NextResponse } from "next/server";
import { reviseDraft } from "@/lib/booking/service";
import { getDatabase } from "@/lib/db/client";
import { prepareDatabase } from "@/lib/db/migrate";
import { isSession, requirePermission } from "@/lib/auth/guard";
import { limit, originAllowed, readCookie, SESSION_COOKIE } from "@/lib/http";

export async function POST(request: NextRequest) {
  const auth = requirePermission(request, "book");
  if (!isSession(auth)) return auth;

  const blocked = limit(request, { name: "draft", limit: 30, windowMs: 60_000 });
  if (blocked) return blocked;
  if (!originAllowed(request)) return NextResponse.json({ error: "Unexpected origin" }, { status: 403 });
  const sessionId = readCookie(request, SESSION_COOKIE);
  const database = await getDatabase();
  if (!sessionId || !database) return NextResponse.json({ error: "No conversation to edit." }, { status: 401 });
  await prepareDatabase(database);
  const body = await request.json().catch(() => ({}));
  const draft = await reviseDraft(database, sessionId, {
    patientName: typeof body.patientName === "string" ? body.patientName.slice(0, 80) : undefined,
    date: typeof body.date === "string" ? body.date : undefined,
    time: typeof body.time === "string" ? body.time : undefined,
  });
  return NextResponse.json({ draft, proposalCleared: true });
}
