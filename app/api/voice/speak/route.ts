import { NextRequest, NextResponse } from "next/server";
import { isSession, requirePermission } from "@/lib/auth/guard";
import { limit, originAllowed } from "@/lib/http";
import { logError } from "@/lib/security/redact";
import { MAX_SPEECH_CHARS, resolveTts, synthesizeSpeech } from "@/lib/voice/tts";

export async function POST(request: NextRequest) {
  const auth = requirePermission(request, "chat");
  if (!isSession(auth)) return auth;

  const blocked = limit(request, { name: "speak", limit: 40, windowMs: 60_000 });
  if (blocked) return blocked;
  if (!originAllowed(request)) return NextResponse.json({ error: "Unexpected origin" }, { status: 403 });

  const config = resolveTts();
  if (!config.ok) return NextResponse.json({ error: config.reason }, { status: 503 });

  const body = await request.json().catch(() => ({}));
  if (typeof body.text !== "string" || !body.text.trim()) {
    return NextResponse.json({ error: "Text is required" }, { status: 400 });
  }
  if (body.text.length > MAX_SPEECH_CHARS * 2) {
    return NextResponse.json({ error: "Text is too long" }, { status: 400 });
  }

  try {
    const audio = await synthesizeSpeech(body.text);
    return new NextResponse(new Uint8Array(audio), {
      status: 200,
      headers: { "Content-Type": "audio/wav", "Cache-Control": "no-store" },
    });
  } catch (error) {
    // The message text is never logged. The page falls back to browser speech.
    logError("voice-speak", error);
    return NextResponse.json({ error: "Studio voice is not available right now." }, { status: 502 });
  }
}
