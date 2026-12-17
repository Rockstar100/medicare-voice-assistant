import { NextRequest, NextResponse } from "next/server";
import { givesMedicalAdvice, stripInventedNow } from "@/lib/booking/speech-guard";
import { emptyDraft, interpret, isAboutMira } from "@/lib/booking/interpret";
import { handlePatientMessage } from "@/lib/booking/service";
import { asideReply, capabilityReply, greetingReply, identityReply, isAside, isVagueHelp, noAnswerReply, noticeReply, vagueHelpReply } from "@/lib/booking/plain-reply";
import { CLINIC } from "@/lib/clinic/catalog";
import { getDatabase } from "@/lib/db/client";
import { prepareDatabase } from "@/lib/db/migrate";
import { limit, originAllowed, readCookie, sessionCookie, SESSION_COOKIE } from "@/lib/http";
import { resolveChatProvider } from "@/lib/providers/config";
import { MIRA_FACTS, RECEPTIONIST_VOICE_PROMPT } from "@/lib/prompts/receptionist";
import { searchKnowledge } from "@/lib/rag/grounded";
import { generateResponse, speakFacts } from "@/lib/rag/llm";
import { isSession, requirePermission } from "@/lib/auth/guard";
import { logError } from "@/lib/security/redact";

const EMERGENCY_FACTS = `Possible emergency.\nTell them to call 911 now.\nAfter-hours phone: ${CLINIC.afterHours}.\nDo not diagnose.\nDo not book a visit.`;
const NOT_STORED = "Scheduling storage is not connected. Do not confirm an appointment.";
const ADVICE_FACTS = `You are not a doctor or a nurse.\nDo not give medical advice, a diagnosis, or a treatment.\nDo not ask them to describe how they feel.\nYou can book a visit.\nClinic phone: ${CLINIC.phone}.`;
const ADVICE_REFUSAL = `I can't give medical advice. I can book a visit, or you can call the front desk at ${CLINIC.phone}.`;

export async function POST(request: NextRequest) {
  const auth = requirePermission(request, "chat");
  if (!isSession(auth)) return auth;

  const blocked = limit(request, { name: "chat", limit: 20, windowMs: 60_000 });
  if (blocked) return blocked;
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "Unexpected origin" }, { status: 403 });
  }

  let body: { message?: unknown; channel?: "text" | "browser" | "live"; details?: { patientName?: unknown; date?: unknown; time?: unknown } };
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
      const spoken = await speakFacts(EMERGENCY_FACTS, body.message);
      const response = /\b911\b/.test(spoken) ? spoken : `${spoken} Call 911.`.trim();
      return NextResponse.json({ response, sources: [], card: null, persistence: "not_configured" });
    }
    if (decision.action.type === "greeting") {
      const greeting = decision.action.kind === "stop"
        ? "They asked you to stop. Say okay, no problem, and that they can ask for anything when they are ready."
        : decision.action.kind === "bye"
        ? `They said goodbye. Clinic phone: ${CLINIC.phone}.`
        : decision.action.kind === "thanks"
          ? "They said thank you."
          : "They greeted you. You can answer a clinic question or book a visit. Do not mention the current day or clock time.";
      const spoken = await speakFacts(greeting, body.message, greetingReply(decision.action.kind));
      const response = decision.action.kind === "hello" ? stripInventedNow(spoken) : spoken;
      return NextResponse.json({ response, sources: [], card: null, persistence: "not_configured" });
    }
    if (decision.action.type === "advice") {
      const spoken = await speakFacts(ADVICE_FACTS, body.message, ADVICE_REFUSAL);
      const response = givesMedicalAdvice(spoken) ? ADVICE_REFUSAL : spoken;
      return NextResponse.json({ response, sources: [], card: null, persistence: "not_configured" });
    }
    if (decision.action.type === "capability") {
      const spoken = await speakFacts(`${MIRA_FACTS}\nYou can answer a clinic question and book, change, or cancel a visit.\nDo not invent a service, a price, an hour, or the current time.`, body.message, capabilityReply());
      return NextResponse.json({ response: stripInventedNow(spoken), sources: [], card: null, persistence: "not_configured" });
    }
    if (decision.action.type === "conversation") {
      if (isVagueHelp(body.message)) {
        return NextResponse.json({ response: vagueHelpReply(), sources: [], card: null, persistence: "not_configured" });
      }
      if (isAside(body.message)) {
        return NextResponse.json({ response: asideReply(), sources: [], card: null, persistence: "not_configured" });
      }
      if (isAboutMira(body.message)) {
        return NextResponse.json({ response: identityReply(), sources: [], card: null, persistence: "not_configured" });
      }
      const found = searchKnowledge(body.message);
      if (!found.enough) {
        return NextResponse.json({ response: noAnswerReply(), sources: [], card: null, persistence: "not_configured" });
      }
      const notes = found.sources.map((source) => source.excerpt.replace(/\b[A-Z][A-Z /-]{3,}:\s*/g, "")).join("\n");
      return NextResponse.json({
        response: await speakFacts(notes, body.message, noticeReply(found.sources, body.message)),
        sources: found.sources,
        card: null,
        persistence: "not_configured",
      });
    }
    if (decision.action.type !== "knowledge") {
      return NextResponse.json({ response: await speakFacts(NOT_STORED, body.message), sources: [], card: null, persistence: "not_configured" });
    }
    const found = searchKnowledge(body.message);
    const safe = noticeReply(found.sources, body.message);
    if (!found.enough) {
      return NextResponse.json({
        response: await speakFacts(safe, body.message, safe),
        sources: [],
        card: null,
        persistence: "not_configured",
      });
    }
    const notes = found.sources.map((source) => source.excerpt.replace(/\b[A-Z][A-Z /-]{3,}:\s*/g, "")).join("\n");
    return NextResponse.json({
      response: await speakFacts(notes, body.message, safe),
      sources: found.sources,
      card: null,
      persistence: "not_configured",
    });
  }

  try {
    await prepareDatabase(database);
    const provider = resolveChatProvider(process.env);
    const result = await handlePatientMessage(database, {
      sessionId: readCookie(request, SESSION_COOKIE),
      message: body.message,
      channel: body.channel ?? "text",
      idempotencyKey: request.headers.get("idempotency-key"),
      bookedBy: auth.userId,
      details: body.details
        ? {
            patientName: typeof body.details.patientName === "string" ? body.details.patientName : undefined,
            date: typeof body.details.date === "string" ? body.details.date : undefined,
            time: typeof body.details.time === "string" ? body.details.time : undefined,
          }
        : undefined,
      complete: provider.ok
        ? async (instructions, user) => {
            const spoken = await generateResponse(
              `${RECEPTIONIST_VOICE_PROMPT}\nSay the desk decision in your own words. One or two short sentences. Do not copy it. Do not add a time, price, name, or booking that is not in the decision. Do not say what time it is now.`,
              user,
              instructions,
              undefined,
              undefined,
              { attempts: 1, timeoutMs: 8000, fast: true }
            );
            const text = spoken.response.replace(/\s+/g, " ").trim();
            if (!text) throw new Error("The receptionist did not answer.");
            return text.slice(0, 600);
          }
        : undefined,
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
