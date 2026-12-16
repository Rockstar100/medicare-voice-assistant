import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { isBookingGrounded } from "../../lib/booking-grounding";
import { setTestClock } from "../../lib/appointment-slots";

/**
 * Tests for isBookingGrounded logic to prevent false positives
 */

describe("Time pattern matching", () => {
  it("should NOT match 'am' in ordinary words", () => {
    const messages = [
      "My name is John",
      "I need a family exam",
      "I am interested in booking",
      "examination tomorrow",
    ];
    
    // These should NOT trigger time detection
    messages.forEach((msg) => {
      const hasAm = /\bam\b/i.test(msg); // Word boundary
      const hasPm = /\bpm\b/i.test(msg);
      const hasTimePattern = /\b\d{1,2}(:\d{2})?\s*(am|pm)\b/i.test(msg);
      
      // "am" appears in "name", "family", "exam", "am" but only "am" as word should match
      if (msg.includes("I am")) {
        expect(hasAm).toBe(true); // "am" as word
      } else {
        expect(hasAm).toBe(false); // Not in name/family/exam
      }
      
      expect(hasPm).toBe(false);
      expect(hasTimePattern).toBe(false); // No actual time like "2pm"
    });
  });

  it("should match genuine times", () => {
    const times = [
      "2pm",
      "10:30am",
      "2 pm",
      "10:30 am",
      "morning",
      "afternoon",
      "evening",
      "noon",
      "midnight",
      "14:30",
    ];
    
    const timePatterns = [
      /\b\d{1,2}(:\d{2})?\s*(am|pm)\b/i,
      /\b(noon|midnight)\b/i,
      /\b(morning|afternoon|evening)\b/i,
      /\b\d{1,2}:\d{2}\b/,
    ];
    
    times.forEach((time) => {
      const matches = timePatterns.some((pattern) => pattern.test(time));
      expect(matches).toBe(true);
    });
  });

  it("should use word boundaries for date terms", () => {
    const messages = [
      "Monday works for me",
      "I'll come tomorrow",
      "today would be great",
      "next week",
    ];
    
    messages.forEach((msg) => {
      const hasDateKeyword = /\b(monday|tomorrow|today|next)\b/i.test(msg);
      expect(hasDateKeyword).toBe(true);
    });
  });

  it("should NOT match date substrings in unrelated words", () => {
    const message = "I ate something today"; // "ate" contains "at" but not "ate" = "at"
    
    const dateTerms = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
    const hasDateKeyword = dateTerms.some((term) => {
      const regex = new RegExp(`\\b${term}\\b`, 'i');
      return regex.test(message);
    });
    
    // "today" should match but not random substrings
    expect(/\btoday\b/i.test(message)).toBe(true);
    expect(hasDateKeyword).toBe(false); // No day names
  });
});

describe("isBookingGrounded matches the model's date and time to the user", () => {
  beforeEach(() => {
    setTestClock(new Date("2026-12-10T12:00:00Z"));
  });

  afterEach(() => {
    setTestClock(null);
  });

  it("does not treat name, family, or exam as a time", () => {
    expect(
      isBookingGrounded("My name is Sam and I need a family exam", [], {
        date: "tomorrow",
        time: "2pm",
      })
    ).toBe(false);

    expect(
      isBookingGrounded("I am interested in an examination tomorrow", [], {
        date: "tomorrow",
        time: "09:00",
      })
    ).toBe(false);
  });

  it("accepts a clock time the user actually said", () => {
    expect(
      isBookingGrounded("Book me for tomorrow at 2pm", [], {
        date: "tomorrow",
        time: "14:00",
      })
    ).toBe(true);

    expect(
      isBookingGrounded("December 15 at 9am works", [], {
        date: "2026-12-15",
        time: "09:00",
      })
    ).toBe(true);

    expect(
      isBookingGrounded("Tuesday at 10:30 am", [], {
        date: "2026-12-15",
        time: "10:30",
      })
    ).toBe(true);
  });

  it("rejects a time or date the model invented", () => {
    expect(
      isBookingGrounded("Book me for tomorrow at 2pm", [], {
        date: "tomorrow",
        time: "3pm",
      })
    ).toBe(false);

    expect(
      isBookingGrounded("Book me for tomorrow at 2pm", [], {
        date: "next friday",
        time: "2pm",
      })
    ).toBe(false);

    expect(
      isBookingGrounded("I want to book a checkup", [], {
        date: "tomorrow",
        time: "morning",
      })
    ).toBe(false);
  });

  it("does not treat morning as 9:00 or zip a date and time from unrelated turns", () => {
    expect(
      isBookingGrounded("Tuesday morning would be perfect", [], {
        date: "2026-12-15",
        time: "09:00",
      })
    ).toBe(false);

    expect(
      isBookingGrounded("at 2pm", [
        { role: "user", content: "Monday works" },
        { role: "assistant", content: "What time?" },
        { role: "user", content: "Actually tell me about parking" },
      ], {
        date: "2026-12-14",
        time: "14:00",
      })
    ).toBe(false);
  });

  it("lets the current message finish the immediately previous date or time", () => {
    expect(
      isBookingGrounded("at 9am", [{ role: "user", content: "Tuesday works" }], {
        date: "2026-12-15",
        time: "09:00",
      })
    ).toBe(true);
  });

  it("does not let an assistant message supply the time", () => {
    expect(
      isBookingGrounded("Yes please book it", [
        { role: "assistant", content: "I can do tomorrow at 2pm" },
      ], {
        date: "tomorrow",
        time: "2pm",
      })
    ).toBe(false);
  });
});

describe("Full grounding validation", () => {
  it("should detect when both date and time are present", () => {
    const userSaid = "I want to book for tomorrow at 2pm";
    
    const hasDate = /\b(tomorrow|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(userSaid);
    const hasTime = /\b\d{1,2}(:\d{2})?\s*(am|pm)\b/i.test(userSaid);
    
    expect(hasDate).toBe(true);
    expect(hasTime).toBe(true);
  });

  it("should reject when time is in substring but not actual time", () => {
    const userSaid = "My name is Sam and I need a family exam";
    
    // Should NOT match "am" in "Sam" or "exam" or "family"
    const hasTime = /\b\d{1,2}(:\d{2})?\s*(am|pm)\b/i.test(userSaid) ||
      /\b(morning|afternoon|evening|noon|midnight)\b/i.test(userSaid);
    
    expect(hasTime).toBe(false);
  });

  it("should detect month names with word boundaries", () => {
    const userSaid = "December 15 would work";
    
    const monthNames = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
    const hasMonth = monthNames.some((month) => {
      const regex = new RegExp(`\\b${month}\\b`, 'i');
      return regex.test(userSaid);
    });
    
    expect(hasMonth).toBe(true);
  });

  it("should handle conversation history", () => {
    const history = [
      "I want to book an appointment",
      "My name is John Smith",
      "Tuesday at 10am would be perfect",
    ];
    
    const combined = history.join(" ");
    
    const hasDate = /\btuesday\b/i.test(combined);
    const hasTime = /\b\d{1,2}(:\d{2})?\s*(am|pm)\b/i.test(combined);
    
    expect(hasDate).toBe(true);
    expect(hasTime).toBe(true);
  });
});
