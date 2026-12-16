import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { getAvailableProvider } from "../../lib/rag/llm";

describe("LLM Module", () => {
  describe("getAvailableProvider", () => {
    const originalOpenAI = process.env.OPENAI_API_KEY;
    const originalGoogle = process.env.GOOGLE_API_KEY;
    const originalProvider = process.env.LLM_PROVIDER;

    beforeEach(() => {
      delete process.env.OPENAI_API_KEY;
      delete process.env.GOOGLE_API_KEY;
      delete process.env.LLM_PROVIDER;
    });

    afterEach(() => {
      if (originalOpenAI) process.env.OPENAI_API_KEY = originalOpenAI;
      else delete process.env.OPENAI_API_KEY;
      if (originalGoogle) process.env.GOOGLE_API_KEY = originalGoogle;
      else delete process.env.GOOGLE_API_KEY;
      if (originalProvider) process.env.LLM_PROVIDER = originalProvider;
      else delete process.env.LLM_PROVIDER;
    });

    it("uses the provider named by LLM_PROVIDER when that key is real", () => {
      process.env.LLM_PROVIDER = "openai";
      process.env.OPENAI_API_KEY = "test-openai-key";
      process.env.GOOGLE_API_KEY = "test-google-key";

      expect(getAvailableProvider()).toBe("openai");
    });

    it("keeps Gemini when both keys exist and LLM_PROVIDER is google", () => {
      process.env.LLM_PROVIDER = "google";
      process.env.OPENAI_API_KEY = "test-openai-key";
      process.env.GOOGLE_API_KEY = "test-google-key";

      expect(getAvailableProvider()).toBe("google");
    });

    it("does not choose a provider from a key alone", () => {
      process.env.GOOGLE_API_KEY = "test-google-key";

      expect(() => getAvailableProvider()).toThrow(/LLM_PROVIDER/);
    });

    it("rejects a placeholder key for the chosen provider", () => {
      process.env.LLM_PROVIDER = "google";
      process.env.GOOGLE_API_KEY = "AIza...";

      expect(() => getAvailableProvider()).toThrow(/placeholder/);
    });
  });
});
