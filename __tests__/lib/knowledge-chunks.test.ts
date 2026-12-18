import fs from "fs";
import os from "os";
import path from "path";
import { describe, expect, it } from "vitest";
import { loadKnowledgeChunks } from "../../lib/rag/grounded";

describe("knowledge chunks", () => {
  it("splits paragraphs the same way for CRLF and LF files", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kb-"));
    fs.writeFileSync(path.join(dir, "a.txt"), "Title\r\n\r\nHOURS:\r\nMonday 8-6\r\n\r\nPRICES:\r\nSick Visit: $120\r\n");
    expect(loadKnowledgeChunks(dir)).toHaveLength(3);
  });

  it("splits the real knowledge base into several chunks per file", () => {
    const bySource = new Map<string, number>();
    for (const chunk of loadKnowledgeChunks()) bySource.set(chunk.sourceId, (bySource.get(chunk.sourceId) ?? 0) + 1);
    expect(bySource.get("insurance-and-pricing")).toBeGreaterThan(3);
  });
});

import { searchKnowledge } from "../../lib/rag/grounded";

describe("price wording", () => {
  it.each(["what do you charge", "how much is a sick visit"])("finds the price list for %s", (question) => {
    const found = searchKnowledge(question);
    expect(found.enough).toBe(true);
    expect(found.sources[0].excerpt).toMatch(/\$\d+/);
  });
});
