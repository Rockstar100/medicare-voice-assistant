import { NextRequest, NextResponse } from "next/server";
import { emptyDraft, interpret } from "@/lib/booking/interpret";
import { handlePatientMessage } from "@/lib/booking/service";
import { EMERGENCY_REPLY } from "@/lib/clinic/catalog";
import { getDatabase } from "@/lib/db/client";
import { prepareDatabase } from "@/lib/db/migrate";
import { limit, originAllowed, readCookie, sessionCookie, SESSION_COOKIE } from "@/lib/http";
import { excerptReply, NOT_ENOUGH, searchKnowledge } from "@/lib/rag/grounded";
import { phraseClinicReply } from "@/lib/rag/llm";
import { isSession, requirePermission } from "@/lib/auth/guard";
import { logError } from "@/lib/security/redact";

const NOT_STORED = "I can answer clinic questions, but I can't confirm an appointment until scheduling storage is connected.";

export async function POST(request: NextRequest) {
  const auth = requirePermission(request, "chat");
  if (!isSession(auth)) return auth;

  const blocked = limit(request, { name: "chat", limit: 20, windowMs: 60_000 });
  if (blocked) return blocked;
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "Unexpected origin" }, { status: 403 });
  }

  let body: { message?: unknown; channel?: "text" | "browser" | "live" };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Message is required" }, { status: 400 });
  }
  if (typeof body.message !== "string" || !body.message.trim()) {
    return NextResponse.json({ error: "Message is required" }, { status: 400 });
  }
  if (body.message.length > 1000) {
    return NextResponse.json({ error: "Message is too long" }, { status: 400 });
  }

  const database = await getDatabase();
  if (!database) {
    const decision = interpret(emptyDraft(), body.message, new Date());
    if (decision.action.type === "emergency") {
      return NextResponse.json({ response: EMERGENCY_REPLY, sources: [], card: null, persistence: "not_configured" });
    }
    if (decision.action.type === "greeting") {
      return NextResponse.json({ response: await phraseClinicReply(decision.action.speech, body.message), sources: [], card: null, persistence: "not_configured" });
    }
    if (decision.action.type !== "knowledge") {
      return NextResponse.json({ response: await phraseClinicReply(NOT_STORED, body.message), sources: [], card: null, persistence: "not_configured" });
    }
    const found = searchKnowledge(body.message);
    const draft = found.enough ? excerptReply(found.sources, body.message) : NOT_ENOUGH;
    return NextResponse.json({
      response: await phraseClinicReply(draft, body.message),
      sources: found.sources,
      card: null,
      persistence: "not_configured",
    });
  }

  try {
    await prepareDatabase(database);
    const result = await handlePatientMessage(database, {
      sessionId: readCookie(request, SESSION_COOKIE),
      message: body.message,
      channel: body.channel ?? "text",
      idempotencyKey: request.headers.get("idempotency-key"),
      bookedBy: auth.userId,
    });
    const response = NextResponse.json(result);
    response.headers.set("Set-Cookie", sessionCookie(result.sessionId));
    return response;
  } catch (error) {
    logError("chat", error);
    const message = error instanceof Error ? error.message : "";
    const status = message.includes("too long") || message.includes("required") ? 400 : 500;
    return NextResponse.json({ error: status === 400 ? message : "I'm having trouble processing that right now. Please try again." }, { status });
  }
}
