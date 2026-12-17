import { describe, expect, it } from "vitest";
import { askNextReply } from "../../lib/booking/plain-reply";
import { claimsMissingName, dropsNameQuestion } from "../../lib/booking/speech-guard";

describe("booking reply guards", () => {
  it("rejects a reply that says a name was saved when there is none", () => {
    expect(claimsMissingName(`I've put down the name as "sICK" for now.`, null)).toBe(true);
    expect(claimsMissingName("Got you down as Sam.", null)).toBe(true);
    expect(claimsMissingName("Got you down as Sam.", "Sam")).toBe(false);
    expect(claimsMissingName("Who should I put the visit under?", null)).toBe(false);
  });

  it("rejects a reply that drops the question about the name", () => {
    const facts = "The patient's name is still needed. Who is the visit for?";
    expect(dropsNameQuestion(facts, "Great, thanks.")).toBe(true);
    expect(dropsNameQuestion(facts, "Who should I put it under?")).toBe(false);
    expect(dropsNameQuestion("Offer for Friday.", "Great, thanks.")).toBe(false);
  });

  it("asks for the next missing detail in plain words", () => {
    const base = { date: "2026-12-18", time: "10:00", timePreference: null, ambiguousTime: null, visitType: "sick", patientName: null };
    expect(askNextReply(base)).toBe("Who should I put the visit under?");
    expect(askNextReply({ ...base, patientName: "Sam" })).toBeUndefined();
    expect(askNextReply({ ...base, date: null })).toBe("What day works for you?");
    expect(askNextReply({ ...base, visitType: null })).toMatch(/follow-up/);
  });
});
