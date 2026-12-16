import { describe, expect, it } from "vitest";
import { formatBookedSlot } from "../../lib/format-slot";

describe("formatBookedSlot", () => {
  it("formats a clinic wall-clock slot without shifting the calendar day", () => {
    expect(formatBookedSlot("2026-12-15", "14:00")).toEqual({
      dateLabel: "Tuesday, December 15, 2026",
      timeLabel: "2:00 PM",
    });
  });

  it("formats midnight, noon, and morning times", () => {
    expect(formatBookedSlot("2026-03-08", "00:30").timeLabel).toBe("12:30 AM");
    expect(formatBookedSlot("2026-03-08", "12:00").timeLabel).toBe("12:00 PM");
    expect(formatBookedSlot("2026-03-08", "09:05").timeLabel).toBe("9:05 AM");
  });

  it("keeps the weekday of the given calendar date around a US daylight-saving change", () => {
    // 2026-03-08 is the US spring-forward Sunday. The clinic date must stay Sunday.
    expect(formatBookedSlot("2026-03-08", "02:30").dateLabel).toBe("Sunday, March 8, 2026");
  });

  it("returns the original strings when they are not a slot", () => {
    expect(formatBookedSlot("Monday", "afternoon")).toEqual({
      dateLabel: "Monday",
      timeLabel: "afternoon",
    });
  });
});
