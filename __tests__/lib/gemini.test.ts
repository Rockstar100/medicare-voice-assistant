import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { getAvailableProvider } from "../../lib/rag/llm";
import {
  getGoogleEmbeddingModel,
  getGoogleFallbackModel,
  getGoogleModel,
  getOpenAIEmbeddingModel,
  getOpenAIModel,
} from "../../lib/rag/models";

const MODEL_VARS = [
  "LLM_PROVIDER",
  "OPENAI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_MODEL",
  "GOOGLE_FALLBACK_MODEL",
  "GOOGLE_EMBEDDING_MODEL",
  "OPENAI_MODEL",
  "OPENAI_EMBEDDING_MODEL",
] as const;

describe("Provider and model selection", () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const name of MODEL_VARS) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
  });

  afterEach(() => {
    for (const name of MODEL_VARS) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });

  it("uses Gemini only when LLM_PROVIDER names it and the key is real", () => {
    process.env.LLM_PROVIDER = "google";
    process.env.GOOGLE_API_KEY = "test-google-key";
    process.env.OPENAI_API_KEY = "test-openai-key";
    expect(getAvailableProvider()).toBe("google");
  });

  it("uses OpenAI only when LLM_PROVIDER names it", () => {
    process.env.LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "test-openai-key";
    process.env.GOOGLE_API_KEY = "test-google-key";
    expect(getAvailableProvider()).toBe("openai");
  });

  it("defaults to the documented Gemini chat and embedding models and no silent fallback", () => {
    expect(getGoogleModel()).toBe("gemini-3.5-flash-lite");
    expect(getGoogleFallbackModel()).toBeNull();
    expect(getGoogleEmbeddingModel()).toBe("gemini-embedding-001");
  });

  it("defaults to the documented OpenAI chat and embedding models", () => {
    expect(getOpenAIModel()).toBe("gpt-6-luna");
    expect(getOpenAIEmbeddingModel()).toBe("text-embedding-3-small");
  });

  it("lets environment variables override the defaults", () => {
    process.env.GOOGLE_MODEL = "custom-chat";
    process.env.GOOGLE_FALLBACK_MODEL = "custom-fallback";
    process.env.GOOGLE_EMBEDDING_MODEL = "custom-embedding";
    process.env.OPENAI_MODEL = "custom-openai";
    process.env.OPENAI_EMBEDDING_MODEL = "custom-openai-embedding";

    expect(getGoogleModel()).toBe("custom-chat");
    expect(getGoogleFallbackModel()).toBe("custom-fallback");
    expect(getGoogleEmbeddingModel()).toBe("custom-embedding");
    expect(getOpenAIModel()).toBe("custom-openai");
    expect(getOpenAIEmbeddingModel()).toBe("custom-openai-embedding");
  });

  it("builds Google embeddings for the named provider even when an OpenAI key is also set", async () => {
    process.env.LLM_PROVIDER = "google";
    process.env.GOOGLE_API_KEY = "test-google-key";
    process.env.OPENAI_API_KEY = "test-openai-key";
    const { getEmbeddings } = await import("../../lib/rag/vector-store-helpers");

    const embeddings = await getEmbeddings();
    expect(embeddings.constructor.name).toBe("GoogleGenerativeAIEmbeddings");
    expect((embeddings as unknown as { model: string }).model).toContain(
      "gemini-embedding-001"
    );
  });

  it("builds OpenAI embeddings only when OpenAI is the named provider", async () => {
    process.env.LLM_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "test-openai-key";
    process.env.GOOGLE_API_KEY = "test-google-key";
    const { getEmbeddings } = await import("../../lib/rag/vector-store-helpers");

    const embeddings = await getEmbeddings();
    expect(embeddings.constructor.name).toBe("OpenAIEmbeddings");
  });

  it("throws when embeddings have no named provider", async () => {
    process.env.GOOGLE_API_KEY = "test-google-key";
    const { getEmbeddings } = await import("../../lib/rag/vector-store-helpers");
    await expect(getEmbeddings()).rejects.toThrow(/LLM_PROVIDER/);
  });
});
