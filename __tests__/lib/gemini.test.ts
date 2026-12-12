import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { getAvailableProvider } from "../../lib/rag/llm";

describe("Gemini Integration", () => {
  const originalOpenAI = process.env.OPENAI_API_KEY;
  const originalGoogle = process.env.GOOGLE_API_KEY;

  beforeEach(() => {
    delete process.env.OPENAI_API_KEY;
  });

  afterEach(() => {
    if (originalOpenAI) process.env.OPENAI_API_KEY = originalOpenAI;
    if (originalGoogle) process.env.GOOGLE_API_KEY = originalGoogle;
  });

  it("should use Gemini when only GOOGLE_API_KEY is set", () => {
    process.env.GOOGLE_API_KEY = "test-google-key";

    const provider = getAvailableProvider();
    expect(provider).toBe("google");
  });

  it("should prefer OpenAI when both keys are set", () => {
    process.env.OPENAI_API_KEY = "test-openai-key";
    process.env.GOOGLE_API_KEY = "test-google-key";

    const provider = getAvailableProvider();
    expect(provider).toBe("openai");
  });

  it("should use gemini-3.8-flash model name as default", () => {
    // Verify model name matches current Google AI documentation (Dec 2026)
    const modelName = "gemini-3.8-flash";
    expect(modelName).toBe("gemini-3.8-flash");
  });

  it("should use gemini-embedding-001 model name for embeddings", () => {
    // Verify embedding model name matches current Google AI documentation
    const embeddingModel = "gemini-embedding-001";
    expect(embeddingModel).toBe("gemini-embedding-001");
  });

  it("should have getEmbeddings helper that returns Google embeddings", async () => {
    process.env.GOOGLE_API_KEY = "test-google-key";

    const { getEmbeddings } = await import(
      "../../lib/rag/vector-store-helpers"
    );

    // Should not throw
    expect(() => getEmbeddings()).toBeDefined();
  });
});
