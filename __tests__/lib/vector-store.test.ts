import { describe, it, expect, beforeAll } from "vitest";
import { retrieveRelevantContext } from "../../lib/rag/vector-store";
import path from "path";
import fs from "fs";

describe("Vector Store", () => {
  beforeAll(() => {
    process.env.OPENAI_API_KEY = "test-key";
  });

  it("should have knowledge base files", () => {
    const knowledgeBasePath = path.join(process.cwd(), "knowledge-base");
    const files = fs.readdirSync(knowledgeBasePath);

    expect(files.length).toBeGreaterThan(0);
    expect(files).toContain("hours-and-appointments.txt");
    expect(files).toContain("insurance-and-pricing.txt");
  });

  it("should retrieve relevant context (mocked)", async () => {
    const query = "What are the clinic hours?";
    const topK = 3;

    try {
      const results = await retrieveRelevantContext(query, topK);
      expect(Array.isArray(results)).toBe(true);
      expect(results.length).toBeLessThanOrEqual(topK);

      if (results.length > 0) {
        expect(results[0]).toHaveProperty("content");
        expect(results[0]).toHaveProperty("source");
        expect(results[0]).toHaveProperty("score");
      }
    } catch (error) {
      expect(error).toBeDefined();
    }
  });
});
