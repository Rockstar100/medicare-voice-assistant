import { describe, expect, it } from "vitest";
import { runToolLoop } from "../../lib/tools/loop";

describe("tool loop", () => {
  it("executes every call in a turn instead of only the first", async () => {
    const seen: string[] = [];
    let step = 0;
    const result = await runToolLoop({
      step: async () => {
        step += 1;
        if (step > 1) return { content: "done", toolCalls: [] };
        return {
          content: "done",
          toolCalls: [
            { name: "search_knowledge", arguments: { query: "hours" } },
            { name: "check_availability", arguments: { date: "2026-12-11" } },
          ],
        };
      },
      execute: async (call) => {
        seen.push(call.name);
        return { ok: true };
      },
    });
    expect(seen).toEqual(["search_knowledge", "check_availability"]);
    expect(result.content).toBe("done");
  });
});
