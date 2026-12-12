import { describe, it, expect, vi } from "vitest";
import path from "path";
import fs from "fs";

// Deterministic bag-of-words embeddings so retrieval runs offline.
const DIMENSIONS = 256;

function embed(text: string): number[] {
  const vector = new Array<number>(DIMENSIONS).fill(0);
  for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) {
    let hash = 0;
    for (const char of word) hash = (hash * 31 + char.charCodeAt(0)) % DIMENSIONS;
    vector[hash] += 1;
  }
  return vector;
}

vi.mock("../../lib/rag/vector-store-helpers", () => ({
  getEmbeddings: async () => ({
    embedDocuments: async (texts: string[]) => texts.map(embed),
    embedQuery: async (text: string) => embed(text),
  }),
}));

import { retrieveRelevantContext } from "../../lib/rag/vector-store";

describe("Vector Store", () => {
  it("has the expected knowledge base files", () => {
    const files = fs.readdirSync(path.join(process.cwd(), "knowledge-base"));

    expect(files).toContain("hours-and-appointments.txt");
    expect(files).toContain("insurance-and-pricing.txt");
  });

  it("returns at most topK results with content, source and score", async () => {
    const results = await retrieveRelevantContext("What are the clinic hours?", 3);

    expect(results.length).toBeGreaterThan(0);
    expect(results.length).toBeLessThanOrEqual(3);
    for (const result of results) {
      expect(typeof result.content).toBe("string");
      expect(typeof result.source).toBe("string");
      expect(typeof result.score).toBe("number");
    }
  });

  it("retrieves the hours document for a question about hours", async () => {
    const results = await retrieveRelevantContext(
      "What are your hours on Saturday and Sunday?",
      3
    );

    expect(results.map((r) => r.source)).toContain("hours-and-appointments");
  });

  it("retrieves the insurance document for a question about insurance", async () => {
    const results = await retrieveRelevantContext(
      "Which insurance plans do you accept?",
      3
    );

    expect(results.map((r) => r.source)).toContain("insurance-and-pricing");
  });
});
