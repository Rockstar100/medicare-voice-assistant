import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { getAvailableProvider, phraseClinicReply } from "../../lib/rag/llm";

describe("LLM Module", () => {
  describe("getAvailableProvider", () => {
    const originalOpenAI = process.env.OPENAI_API_KEY;
    const originalGoogle = process.env.GOOGLE_API_KEY;

    beforeEach(() => {
      delete process.env.OPENAI_API_KEY;
      delete process.env.GOOGLE_API_KEY;
      delete process.env.AZURE_OPENAI_API_KEY;
      delete process.env.AZURE_OPENAI_ENDPOINT;
      delete process.env.AZURE_OPENAI_MODELS;
      delete process.env.CHAT_PROVIDER;
      delete process.env.EMBEDDING_PROVIDER;
    });

    afterEach(() => {
      if (originalOpenAI) process.env.OPENAI_API_KEY = originalOpenAI;
      if (originalGoogle) process.env.GOOGLE_API_KEY = originalGoogle;
    });

    it("does not silently prefer OpenAI when both keys are set", () => {
      process.env.OPENAI_API_KEY = "test-openai-key";
      process.env.GOOGLE_API_KEY = "test-google-key";

      expect(() => getAvailableProvider()).toThrow(/CHAT_PROVIDER/);
    });

    it("uses the explicit chat provider", () => {
      process.env.CHAT_PROVIDER = "openai";
      process.env.OPENAI_API_KEY = "test-openai-key";
      process.env.GOOGLE_API_KEY = "test-google-key";

      expect(getAvailableProvider()).toBe("openai");
      delete process.env.CHAT_PROVIDER;
    });

    it("should use Google if only Google key is set", () => {
      process.env.GOOGLE_API_KEY = "test-google-key";

      expect(getAvailableProvider()).toBe("google");
    });

    it("keeps the clinic draft when no chat model is configured", async () => {
      const draft = "Okay. Friday at 10:30 AM with Dr. Chen. Shall I book it?";
      await expect(phraseClinicReply(draft, "book Friday")).resolves.toBe(draft);
    });

    it("should throw error if no keys are set", () => {
      expect(() => getAvailableProvider()).toThrow(
        "No chat provider is configured. Set OPENAI_API_KEY, GOOGLE_API_KEY, or the Azure OpenAI settings."
      );
    });
  });
});
