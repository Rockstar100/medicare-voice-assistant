import { describe, it, expect, beforeEach } from "vitest";
import { GET } from "../../app/api/health/route";

describe("Health API", () => {
  beforeEach(() => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
  });

  it("should return ok status when API key is present", async () => {
    process.env.OPENAI_API_KEY = "test-key";

    const response = await GET();
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.status).toBe("ok");
    expect(data.hasApiKey).toBe(true);
    expect(data.provider).toBe("openai");
  });

  it("should return error when no API key is present", async () => {
    const response = await GET();
    const data = await response.json();

    expect(response.status).toBe(503);
    expect(data.status).toBe("error");
    expect(data.hasApiKey).toBe(false);
    expect(data.message).toContain("No LLM API key found");
  });

  it("should prefer OpenAI over Google", async () => {
    process.env.OPENAI_API_KEY = "openai-key";
    process.env.GOOGLE_API_KEY = "google-key";

    const response = await GET();
    const data = await response.json();

    expect(data.provider).toBe("openai");
  });
});
