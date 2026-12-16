import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { GET } from "../../app/api/health/route";

describe("Health API", () => {
  const saved = {
    openai: process.env.OPENAI_API_KEY,
    google: process.env.GOOGLE_API_KEY,
    provider: process.env.LLM_PROVIDER,
  };

  beforeEach(() => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    delete process.env.LLM_PROVIDER;
  });

  afterEach(() => {
    if (saved.openai === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = saved.openai;
    if (saved.google === undefined) delete process.env.GOOGLE_API_KEY;
    else process.env.GOOGLE_API_KEY = saved.google;
    if (saved.provider === undefined) delete process.env.LLM_PROVIDER;
    else process.env.LLM_PROVIDER = saved.provider;
  });

  it("reports a configured provider without claiming the connection was tested", async () => {
    process.env.LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "test-key";

    const response = await GET();
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.status).toBe("configured");
    expect(data.hasApiKey).toBe(true);
    expect(data.provider).toBe("openai");
    expect(data.connectionTested).toBe(false);
    expect(data.chat.connectionTested).toBe(false);
    expect(data.embeddings.provider).toBe("openai");
    expect(data.voice.detail).toContain("browser");
    expect(data.billing.signInWithChatgpt).toBe("unavailable");
  });

  it("does not treat a key as a selected provider", async () => {
    process.env.OPENAI_API_KEY = "test-key";

    const response = await GET();
    const data = await response.json();

    expect(response.status).toBe(503);
    expect(data.status).toBe("misconfigured");
    expect(data.hasApiKey).toBe(false);
    expect(data.connectionTested).toBe(false);
    expect(data.problems[0]).toContain("LLM_PROVIDER");
  });

  it("rejects the example placeholder even when the provider is named", async () => {
    process.env.LLM_PROVIDER = "google";
    process.env.GOOGLE_API_KEY = "AIza...";
    process.env.OPENAI_API_KEY = "sk-live-looking-key";

    const response = await GET();
    const data = await response.json();

    expect(response.status).toBe(503);
    expect(data.provider).toBe("google");
    expect(data.hasApiKey).toBe(false);
    expect(data.problems[0]).toContain("placeholder");
    expect(data.chat.key).toBe("placeholder");
  });

  it("does not switch to OpenAI when Gemini is the named provider", async () => {
    process.env.LLM_PROVIDER = "google";
    process.env.GOOGLE_API_KEY = "google-key";
    process.env.OPENAI_API_KEY = "openai-key";

    const response = await GET();
    const data = await response.json();

    expect(data.provider).toBe("google");
    expect(data.embeddings.provider).toBe("google");
  });
});
