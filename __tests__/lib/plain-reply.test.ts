import { describe, expect, it } from "vitest";
import {
  askNextReply,
  greetingReply,
  isAside,
  isVagueHelp,
  noticeReply,
} from "../../lib/booking/plain-reply";

const empty = {
  date: null,
  time: null,
  timePreference: null,
  ambiguousTime: null,
  visitType: null,
  patientName: null,
};

describe("plain replies", () => {
  it("asks for what the desk still needs, one thing at a time", () => {
    expect(askNextReply(empty)).toBe("What day works for you?");
    expect(askNextReply({ ...empty, date: "2026-12-18" })).toBe("What time works for you?");
    expect(askNextReply({ ...empty, date: "2026-12-18", ambiguousTime: { hour: 10 } })).toBe("Is that morning or afternoon?");
    expect(askNextReply({ ...empty, date: "2026-12-18", time: "10:00" })).toMatch(/kind of visit/);
    expect(askNextReply({ ...empty, date: "2026-12-18", time: "10:00", visitType: "sick" })).toBe(
      "Who should I put the visit under?"
    );
  });

  it("asks nothing once everything is known", () => {
    expect(
      askNextReply({ ...empty, date: "2026-12-18", time: "10:00", visitType: "sick", patientName: "Sam Patel" })
    ).toBeUndefined();
  });

  it("answers stop, thanks, bye and hello like a person", () => {
    expect(greetingReply("stop")).toMatch(/^No problem/);
    expect(greetingReply("thanks")).toMatch(/welcome/i);
    expect(greetingReply("bye")).toMatch(/Take care/);
    expect(greetingReply("hello")).toMatch(/Mira/);
  });

  it("never says it has no answer to a stop", () => {
    expect(greetingReply("stop")).not.toMatch(/don't have/i);
  });

  it("falls back to a plain no-answer line when nothing was found", () => {
    expect(noticeReply([], "what is the meaning of life")).toMatch(/I don't have that/);
  });

  it("recognises a vague request for help but not a real question", () => {
    expect(isVagueHelp("need help")).toBe(true);
    expect(isVagueHelp("hi, can you help me?")).toBe(true);
    expect(isVagueHelp("can you help me book a visit on Friday")).toBe(false);
  });

  it("recognises confusion about Mira but not a clinic question", () => {
    expect(isAside("why scripts")).toBe(true);
    expect(isAside("wtf are you saying")).toBe(true);
    expect(isAside("what are your hours")).toBe(false);
  });
});

import { isPresenceCheck, presenceReply, stillCancellingReply } from "../../lib/booking/plain-reply";

describe("presence and waiting cancel", () => {
  it("answers 'are you listening' instead of saying it has no answer", () => {
    expect(isPresenceCheck("Hey are you listening")).toBe(true);
    expect(isPresenceCheck("are you there?")).toBe(true);
    expect(isPresenceCheck("what are your hours")).toBe(false);
    expect(presenceReply()).toMatch(/here and listening/);
  });

  it("says plainly that a cancel is waiting for a yes", () => {
    expect(stillCancellingReply()).toMatch(/yes to cancel/);
    expect(stillCancellingReply()).not.toMatch(/front desk|notice|phone|email/i);
  });
});
