import { NextRequest, NextResponse } from "next/server";
import { resolveChatProvider, resolveVoiceProvider } from "@/lib/providers/config";
import { RECEPTIONIST_VOICE_PROMPT } from "@/lib/prompts/receptionist";
import { liveSessionBody } from "@/lib/voice/live-events";
import { limit, originAllowed } from "@/lib/http";
import { classifyUpstreamFailure } from "@/lib/providers/config";
import { logError } from "@/lib/security/redact";

export async function POST(request: NextRequest) {
  const blocked = limit(request, { name: "voice-session", limit: 10, windowMs: 60_000 });
  if (blocked) return blocked;
  if (!originAllowed(request)) return NextResponse.json({ error: "Unexpected origin" }, { status: 403 });

  const voice = resolveVoiceProvider();
  if (voice.provider !== "live") {
    return NextResponse.json(
      { error: "Natural voice is not configured. Browser speech remains available as a labeled fallback.", status: voice.status },
      { status: 503 }
    );
  }
  const key = resolveChatProvider();
  if (!key.ok || key.provider !== "openai") {
    const openai = process.env.OPENAI_API_KEY;
    if (!openai || openai.includes("...")) {
      return NextResponse.json({ error: "The OpenAI voice credential is not configured.", status: "not_configured" }, { status: 503 });
    }
  }
  const credential = process.env.OPENAI_API_KEY?.trim();
  if (!credential || credential.includes("...")) {
    return NextResponse.json({ error: "The OpenAI voice credential is not configured.", status: "invalid_credential" }, { status: 503 });
  }

  const body = await request.json().catch(() => ({}));
  if (typeof body.sdp !== "string" || !body.sdp.trim() || body.sdp.length > 64_000) {
    return NextResponse.json({ error: "An SDP offer is required" }, { status: 400 });
  }

  const model = process.env.OPENAI_LIVE_MODEL || "gpt-live-1.1";
  try {
    const upstream = await fetch("https://api.openai.com/v1/live/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${credential}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(liveSessionBody(body.sdp, RECEPTIONIST_VOICE_PROMPT, model)),
    });
    const payload = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const status = classifyUpstreamFailure(upstream.status, JSON.stringify(payload));
      return NextResponse.json({ error: "Live session was not created.", status }, { status: upstream.status });
    }
    const sessionId = payload?.session?.id;
    const sdp = payload?.transport?.sdp;
    if (typeof sessionId !== "string" || typeof sdp !== "string") {
      return NextResponse.json({ error: "Live session response was incomplete.", status: "temporary_failure" }, { status: 502 });
    }
    return NextResponse.json({ sessionId, sdp }, { status: 201 });
  } catch (error) {
    logError("voice-session", error);
    return NextResponse.json({ error: "Live session was not created.", status: "temporary_failure" }, { status: 502 });
  }
}
