import { afterEach, describe, expect, it, vi } from "vitest";
import { pcmToWav, resolveTts, speakable, synthesizeSpeech } from "../../lib/voice/tts";

const google = { CHAT_PROVIDER: "google", GOOGLE_API_KEY: "real-looking-key-123456" };

afterEach(() => vi.restoreAllMocks());

describe("studio voice", () => {
  it("is off unless it is asked for", () => {
    expect(resolveTts(google).ok).toBe(false);
    expect(resolveTts({ ...google, TTS_PROVIDER: "google" })).toMatchObject({ ok: true, provider: "google" });
  });

  it("uses the same vendor that writes the reply", () => {
    expect(resolveTts({ ...google, TTS_PROVIDER: "openai" }).ok).toBe(false);
  });

  it("needs an Azure speech deployment before it turns on", () => {
    const azure = { TTS_PROVIDER: "azure", CHAT_PROVIDER: "azure", AZURE_OPENAI_ENDPOINT: "https://clinic.openai.azure.com", AZURE_OPENAI_API_KEY: "real-looking-key-123456", AZURE_OPENAI_MODELS: '["gpt-5-mini"]' };
    expect(resolveTts(azure).ok).toBe(false);
    expect(resolveTts({ ...azure, AZURE_OPENAI_TTS_DEPLOYMENT: "gpt-4o-mini-tts" })).toMatchObject({ ok: true, provider: "azure" });
  });

  it("can be turned off", () => {
    expect(resolveTts({ ...google, TTS_PROVIDER: "off" }).ok).toBe(false);
    expect(resolveTts({}).ok).toBe(false);
  });

  it("wraps PCM in a valid WAV header", () => {
    const wav = pcmToWav(Buffer.alloc(100), 24000);
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.toString("ascii", 8, 12)).toBe("WAVE");
    expect(wav.readUInt32LE(24)).toBe(24000);
    expect(wav.readUInt32LE(40)).toBe(100);
    expect(wav.length).toBe(144);
  });

  it("strips symbols the voice would read aloud", () => {
    expect(speakable("**Hello**   there `friend`")).toBe("Hello there friend");
  });

  it("returns a WAV from the Google speech response without sending the key in the URL", async () => {
    const pcm = Buffer.alloc(48).toString("base64");
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { data: pcm, mimeType: "audio/L16;codec=pcm;rate=24000" } }] } }] }), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchMock);
    const wav = await synthesizeSpeech("Hi there", { ...google, TTS_PROVIDER: "google" });
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).not.toContain("key=");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe(google.GOOGLE_API_KEY);
    vi.unstubAllGlobals();
  });

  it("fails clearly so the page can fall back to browser speech", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    await expect(synthesizeSpeech("Hi", { ...google, TTS_PROVIDER: "google" })).rejects.toThrow(/failed/);
    vi.unstubAllGlobals();
  });
});
