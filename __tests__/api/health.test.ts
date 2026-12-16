import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { GET } from "../../app/api/health/route";

describe("Health API", () => {
  beforeEach(() => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    delete process.env.AZURE_OPENAI_API_KEY;
    delete process.env.AZURE_OPENAI_ENDPOINT;
    delete process.env.AZURE_OPENAI_MODELS;
    delete process.env.CHAT_PROVIDER;
    delete process.env.VOICE_PROVIDER;
    delete process.env.DATABASE_URL;
  });

  afterEach(() => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    delete process.env.AZURE_OPENAI_API_KEY;
    delete process.env.AZURE_OPENAI_ENDPOINT;
    delete process.env.AZURE_OPENAI_MODELS;
    delete process.env.CHAT_PROVIDER;
  });

  it("reports an unverified provider when a key is present", async () => {
    process.env.CHAT_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "test-openai-key";

    const response = await GET(new Request("http://127.0.0.1:3000/api/health", { headers: { host: "127.0.0.1:3000" } }));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.status).toBe("ok");
    expect(data.chat.status).toBe("configured_unverified");
    expect(data.chat.label).not.toMatch(/connected/i);
    expect(JSON.stringify(data).toLowerCase()).not.toContain('"connected":true');
    expect(data.hipaaCompliant).toBe(false);
  });

  it("stays healthy and reports chat as not configured when no key is present", async () => {
    const response = await GET(new Request("http://127.0.0.1:3000/api/health", { headers: { host: "127.0.0.1:3000" } }));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.chat.status).toBe("not_configured");
    expect(data.booking.status).toBe("not_configured");
  });

  it("does not prefer OpenAI when both keys are set", async () => {
    process.env.OPENAI_API_KEY = "test-openai-key";
    process.env.GOOGLE_API_KEY = "test-google-key";

    const response = await GET(new Request("http://127.0.0.1:3000/api/health", { headers: { host: "127.0.0.1:3000" } }));
    const data = await response.json();

    expect(data.chat.status).toBe("not_configured");
    expect(data.chat.message).toMatch(/CHAT_PROVIDER/);
  });
});
