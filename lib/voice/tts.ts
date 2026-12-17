import { resolveChatProvider } from "../providers/config";

/**
 * Studio voice: the reply text is turned into real speech by the same vendor that already
 * writes the reply, so no patient text goes to a second company. Set TTS_PROVIDER=off to disable.
 */

type EnvLike = Record<string, string | undefined>;

export type TtsProvider = "google" | "openai" | "azure";

export type TtsConfig = { ok: true; provider: TtsProvider; credential: string } | { ok: false; reason: string };

export const MAX_SPEECH_CHARS = 600;

export function resolveTts(env: EnvLike = process.env): TtsConfig {
  const requested = env.TTS_PROVIDER?.trim().toLowerCase();
  if (requested === "off") return { ok: false, reason: "Studio voice is turned off." };
  const chat = resolveChatProvider(env);
  if (!chat.ok) return { ok: false, reason: chat.message };
  const provider = requested === "google" || requested === "openai" || requested === "azure" ? requested : chat.provider;
  if (provider !== "google" && provider !== "openai" && provider !== "azure") {
    return { ok: false, reason: "Studio voice needs a Google, OpenAI, or Azure OpenAI key." };
  }
  if (provider === "azure" && !env.AZURE_OPENAI_TTS_DEPLOYMENT?.trim()) {
    return { ok: false, reason: "Set AZURE_OPENAI_TTS_DEPLOYMENT to a text-to-speech deployment to turn on studio voice." };
  }
  if (chat.provider !== provider) {
    // Never send patient text to a vendor other than the one that writes the reply.
    return { ok: false, reason: "Studio voice must use the same provider as chat." };
  }
  return { ok: true, provider, credential: chat.credential };
}

/** Wrap raw 16-bit PCM in a WAV header so any browser can play it. */
export function pcmToWav(pcm: Buffer, sampleRate = 24000, channels = 1, bitsPerSample = 16): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE((channels * bitsPerSample) / 8, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

const STYLE = "Say this warmly and naturally, like a friendly front-desk receptionist on the phone, at an easy pace:";

async function googleSpeech(text: string, key: string, env: EnvLike): Promise<Buffer> {
  const model = env.GOOGLE_TTS_MODEL?.trim() || "gemini-2.5-flash-preview-tts";
  const voiceName = env.GOOGLE_TTS_VOICE?.trim() || "Aoede";
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: `${STYLE} ${text}` }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
      },
    }),
  });
  if (!response.ok) throw new Error(`Google speech failed with ${response.status}`);
  const payload = (await response.json()) as {
    candidates?: { content?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] } }[];
  };
  const inline = payload.candidates?.[0]?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData;
  if (!inline?.data) throw new Error("Google speech returned no audio");
  const rate = Number(/rate=(\d+)/.exec(inline.mimeType ?? "")?.[1]) || 24000;
  return pcmToWav(Buffer.from(inline.data, "base64"), rate);
}

async function openaiSpeech(text: string, key: string, env: EnvLike, azure = false): Promise<Buffer> {
  const endpoint = env.AZURE_OPENAI_ENDPOINT?.trim().replace(/\/$/, "");
  if (azure && !endpoint) throw new Error("AZURE_OPENAI_ENDPOINT is not set");
  const url = azure ? `${endpoint}/openai/v1/audio/speech` : "https://api.openai.com/v1/audio/speech";
  const model = azure ? env.AZURE_OPENAI_TTS_DEPLOYMENT!.trim() : env.OPENAI_TTS_MODEL?.trim() || "gpt-4o-mini-tts";
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      voice: env.OPENAI_TTS_VOICE?.trim() || "coral",
      input: text,
      instructions: STYLE.replace(/:$/, "."),
      response_format: "wav",
    }),
  });
  if (!response.ok) throw new Error(`${azure ? "Azure" : "OpenAI"} speech failed with ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/** Plain words only: no markdown or symbols the voice would read out loud. */
export function speakable(text: string): string {
  return text
    .replace(/[*_`#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_SPEECH_CHARS);
}

export async function synthesizeSpeech(text: string, env: EnvLike = process.env): Promise<Buffer> {
  const config = resolveTts(env);
  if (!config.ok) throw new Error(config.reason);
  const clean = speakable(text);
  if (!clean) throw new Error("There is nothing to say.");
  if (config.provider === "google") return googleSpeech(clean, config.credential, env);
  return openaiSpeech(clean, config.credential, env, config.provider === "azure");
}
