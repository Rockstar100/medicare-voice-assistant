import { describe, expect, it, vi, afterEach } from "vitest";
import { emptyDraft, interpret } from "../../lib/booking/interpret";
import { spokenWhen } from "../../lib/booking/service";

const now = new Date("2026-12-14T18:00:00Z");

function asking(overrides = {}) {
  return { ...emptyDraft(), date: "2026-12-17", time: "10:00", visitType: "sick" as const, ...overrides };
}

describe("turns while booking", () => {
  it.each(["STOP", "stop it", "never mind", "forget it", "that's all"])("treats %s as a stop", (text) => {
    expect(interpret(asking(), text, now).action).toEqual({ type: "greeting", kind: "stop" });
  });

  it("keeps the booking details when told to stop", () => {
    const result = interpret(asking(), "stop", now);
    expect(result.draft.date).toBe("2026-12-17");
    expect(result.draft.visitType).toBe("sick");
  });

  it("takes a plain reply as the name once the desk is asking for it", () => {
    expect(interpret(asking(), "pARVEEN", now).draft.patientName).toMatch(/^Parveen$/i);
    expect(interpret(asking(), "sam patel", now).draft.patientName).toMatch(/^Sam Patel$/i);
  });

  it("never takes a visit type or a yes as the name", () => {
    expect(interpret(asking({ visitType: null }), "sICK", now).draft.patientName).toBeNull();
    expect(interpret(asking(), "yes", now).draft.patientName).toBeNull();
    expect(interpret(asking(), "ok", now).draft.patientName).toBeNull();
  });

  it("does not guess a name before the desk asks for one", () => {
    expect(interpret(emptyDraft(), "parveen", now).draft.patientName).toBeNull();
  });
});

describe("how an offer is worded", () => {
  afterEach(() => vi.useRealTimers());

  it("says today and tomorrow in the clinic's own time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-17T18:00:00Z")); // Thursday 10:00 in San Francisco
    expect(spokenWhen("2026-12-17", "10:30")).toBe("today at 10:30 AM");
    expect(spokenWhen("2026-12-18", "10:30")).toBe("tomorrow at 10:30 AM");
  });

  it("uses the weekday for any other day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T18:00:00Z"));
    expect(spokenWhen("2026-12-17", "10:30")).toBe("Thursday at 10:30 AM");
  });
});

describe("questions about price are answered, not turned into a booking", () => {
  it.each(["how much is a sick visit", "how much does a physical cost", "what do you charge for a follow up", "do you take copay"])(
    "treats %s as a clinic question",
    (text) => {
      expect(interpret(emptyDraft(), text, now).action).toEqual({ type: "knowledge" });
    }
  );

  it("still books when the patient asks to book", () => {
    expect(interpret(emptyDraft(), "I want to book a sick visit", now).action).toEqual({ type: "scheduling" });
  });
});
