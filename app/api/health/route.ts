import { NextResponse } from "next/server";
import { databaseUrl } from "@/lib/db/client";
import {
  azureChatModels,
  llamaModel,
  livePricePerMinute,
  resolveChatProvider,
  resolveEmbeddingProvider,
  resolveVoiceProvider,
  statusLabel,
} from "@/lib/providers/config";
import { capabilityReport } from "@/lib/siwc/adapter";
import { resolveTts } from "@/lib/voice/tts";

export async function GET(request: Request) {
  const host = request.headers.get("host") || "";
  const chat = resolveChatProvider();
  const embeddings = resolveEmbeddingProvider();
  const voice = resolveVoiceProvider();
  const siwc = capabilityReport(process.env, host);
  const price = livePricePerMinute();

  return NextResponse.json({
    status: "ok",
    demo: true,
    hipaaCompliant: false,
    realPatientData: false,
    chat: chat.ok
      ? {
          provider: chat.provider,
          status: "configured_unverified",
          label: statusLabel("configured_unverified"),
          ...(chat.provider === "azure" ? { model: azureChatModels()[0] } : {}),
          ...(chat.provider === "llama" ? { model: llamaModel() } : {}),
        }
      : { status: chat.status, label: statusLabel(chat.status), message: chat.message },
    embeddings: embeddings.ok
      ? { provider: embeddings.provider, status: "configured_unverified", label: statusLabel("configured_unverified") }
      : { status: embeddings.status, label: statusLabel(embeddings.status) },
    voice: {
      provider: voice.provider,
      status: voice.status,
      label: statusLabel(voice.status),
      naturalVoice: voice.provider === "live" && voice.status !== "not_configured" && voice.status !== "invalid_credential",
      studioVoice: resolveTts().ok,
      message: voice.message,
    },
    booking: databaseUrl() ? { status: "configured_unverified" } : { status: "not_configured" },
    siwc,
    estimatedLiveUsdPerMinute: price,
    costEstimate: price === null ? "No live-minute price is set, so a cost is not shown." : `The saved live-voice estimate is $${price} per minute.`,
  });
}
