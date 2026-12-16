import { describe, expect, it } from "vitest";
import { emptyDraft, extractClock, interpret } from "../../lib/booking/interpret";

const NOW = new Date("2026-12-10T20:00:00.000Z");

describe("booking field extraction", () => {
  it("does not turn a morning preference into 09:00", () => {
    expect(extractClock("tomorrow morning").time).toBeNull();
    expect(extractClock("tomorrow morning").preference).toBe("morning");
  });

  it("keeps the latest date and the latest time from one message", () => {
    const decision = interpret(emptyDraft(), "Monday at 9:00 am actually Wednesday at 4:00 pm", NOW);
    expect(decision.draft.time).toBe("16:00");
    expect(decision.draft.date).not.toBeNull();
  });

  it("does not treat a sentence that merely contains yes as confirmation", () => {
    const decision = interpret(emptyDraft(), "yes book me tomorrow at 9", NOW);
    expect(decision.action.type).toBe("scheduling");
  });
});
