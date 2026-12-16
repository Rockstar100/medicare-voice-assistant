import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { resolveChatProvider, resolveEmbeddingProvider } from "../../lib/providers/config";
import { getAvailableProvider } from "../../lib/rag/llm";
import {
  getGoogleEmbeddingModel,
  getGoogleFallbackModel,
  getGoogleModel,
  getOpenAIEmbeddingModel,
  getOpenAIModel,
} from "../../lib/rag/models";

const MODEL_VARS = [
  "OPENAI_API_KEY",
  "GOOGLE_API_KEY",
  "AZURE_OPENAI_API_KEY",
  "AZURE_OPENAI_ENDPOINT",
  "AZURE_OPENAI_MODELS",
  "LLAMA_API_KEY",
  "LLAMA_BASE_URL",
  "LLAMA_MODEL",
  "GOOGLE_MODEL",
  "GOOGLE_FALLBACK_MODEL",
  "GOOGLE_EMBEDDING_MODEL",
  "OPENAI_MODEL",
  "OPENAI_EMBEDDING_MODEL",
  "CHAT_PROVIDER",
  "EMBEDDING_PROVIDER",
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

  it("uses Gemini when only GOOGLE_API_KEY is set", () => {
    process.env.GOOGLE_API_KEY = "test-google-key";
    expect(getAvailableProvider()).toBe("google");
  });

  it("requires an explicit provider when both keys are set", () => {
    process.env.OPENAI_API_KEY = "test-openai-key";
    process.env.GOOGLE_API_KEY = "test-google-key";
    expect(() => getAvailableProvider()).toThrow(/CHAT_PROVIDER/);
  });

  it("defaults to the documented Gemini models and does not invent a fallback", () => {
    expect(getGoogleModel()).toBe("gemini-3.5-flash-lite");
    expect(getGoogleFallbackModel()).toBeNull();
    expect(getGoogleEmbeddingModel()).toBe("gemini-embedding-001");
  });

  it("defaults to the documented OpenAI chat and embedding models", () => {
    expect(getOpenAIModel()).toBe("gpt-6-luna");
    expect(getOpenAIEmbeddingModel()).toBe("text-embedding-3-small");
  });

  it("uses Llama when that provider and a base URL are set", () => {
    process.env.CHAT_PROVIDER = "llama";
    process.env.LLAMA_API_KEY = "test-llama-key";
    process.env.LLAMA_BASE_URL = "http://127.0.0.1:11434/v1";
    process.env.LLAMA_MODEL = "llama-3.3-70b";
    process.env.OPENAI_API_KEY = "test-openai-key";
    expect(getAvailableProvider()).toBe("llama");
    const resolved = resolveChatProvider();
    expect(resolved.ok && resolved.provider).toBe("llama");
  });

  it("rejects a public http Llama address and Llama embeddings", () => {
    process.env.CHAT_PROVIDER = "llama";
    process.env.LLAMA_API_KEY = "test-llama-key";
    process.env.LLAMA_BASE_URL = "http://llama.example/v1";
    expect(resolveChatProvider().ok).toBe(false);
    process.env.EMBEDDING_PROVIDER = "llama";
    expect(resolveEmbeddingProvider().ok).toBe(false);
  });

  it("uses Azure when that provider and its models are set", () => {
    process.env.CHAT_PROVIDER = "azure";
    process.env.AZURE_OPENAI_API_KEY = "test-azure-key";
    process.env.AZURE_OPENAI_ENDPOINT = "https://example.services.ai.azure.com";
    process.env.AZURE_OPENAI_MODELS = '["gpt-5-mini","gpt-4o-code"]';
    process.env.GOOGLE_API_KEY = "test-google-key";
    expect(getAvailableProvider()).toBe("azure");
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

  it("builds Google embeddings with the configured model when only a Google key is set", async () => {
    process.env.GOOGLE_API_KEY = "test-google-key";
    const { getEmbeddings } = await import("../../lib/rag/vector-store-helpers");

    const embeddings = await getEmbeddings();
    expect(embeddings.constructor.name).toBe("GoogleGenerativeAIEmbeddings");
    expect((embeddings as unknown as { model: string }).model).toContain(
      "gemini-embedding-001"
    );
  });

  it("builds OpenAI embeddings when that provider is selected", async () => {
    process.env.EMBEDDING_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "test-openai-key";
    process.env.GOOGLE_API_KEY = "test-google-key";
    const { getEmbeddings } = await import("../../lib/rag/vector-store-helpers");

    const embeddings = await getEmbeddings();
    expect(embeddings.constructor.name).toBe("OpenAIEmbeddings");
    delete process.env.EMBEDDING_PROVIDER;
  });

  it("throws when no key is available for embeddings", async () => {
    const { getEmbeddings } = await import("../../lib/rag/vector-store-helpers");
    await expect(getEmbeddings()).rejects.toThrow(/No embedding provider is configured/);
  });
});
