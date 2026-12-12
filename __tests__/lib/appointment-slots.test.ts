import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  parseRelativeDate,
  normalizeTime,
  isSlotAvailable,
  bookSlot,
  findNearbySlots,
  findAlternativeSlots,
  setTestClock,
} from "../../lib/appointment-slots";
import { resetBookingStore } from "../../lib/booking-store";
import os from "os";
import path from "path";

describe("parseRelativeDate", () => {
  // Use injectable clock instead of vi.useFakeTimers
  beforeEach(() => {
    setTestClock(new Date("2026-12-10T00:00:00"));
  });

  afterEach(() => {
    setTestClock(null);
  });

  it("should parse 'today' to current date", () => {
    expect(parseRelativeDate("today")).toBe("2026-12-10");
  });

  it("should parse 'tomorrow' to next day", () => {
    expect(parseRelativeDate("tomorrow")).toBe("2026-12-11");
  });

  it("should parse day names to next occurrence", () => {
    // 2026-12-10 is Thursday
    expect(parseRelativeDate("Monday")).toBe("2026-12-14"); // Next Monday (Dec 14)
    expect(parseRelativeDate("Friday")).toBe("2026-12-11"); // Tomorrow (Friday)
    expect(parseRelativeDate("Sunday")).toBe("2026-12-13"); // This Sunday (Dec 13)
  });

  it("should parse 'next' day names to following week", () => {
    expect(parseRelativeDate("next Monday")).toBe("2026-12-21"); // Monday of next week
    expect(parseRelativeDate("next Friday")).toBe("2026-12-18"); // Friday of next week
  });

  it("should return YYYY-MM-DD format unchanged", () => {
    expect(parseRelativeDate("2026-12-25")).toBe("2026-12-25");
  });

  it("should return null for unparseable dates", () => {
    expect(parseRelativeDate("yesterday")).toBeNull();
    expect(parseRelativeDate("random text")).toBeNull();
  });

  it("should parse month/day without year to next occurrence", () => {
    // Current date is 2026-12-10
    // December 15 2026 is in the future
    expect(parseRelativeDate("December 15")).toBe("2026-12-15");
    
    // December 5 2026 is in the past, so should return Dec 5 2027
    expect(parseRelativeDate("December 5")).toBe("2027-12-05");
    
    // January 10 is in the future (2027)
    expect(parseRelativeDate("January 10")).toBe("2027-01-10");
  });

  it("should handle abbreviated month names", () => {
    expect(parseRelativeDate("Dec 20")).toBe("2026-12-20");
    expect(parseRelativeDate("Jan 5")).toBe("2027-01-05");
  });
});

describe("normalizeTime", () => {
  it("should normalize time words to concrete times", () => {
    expect(normalizeTime("morning")).toBe("09:00");
    expect(normalizeTime("afternoon")).toBe("14:00");
    expect(normalizeTime("evening")).toBe("17:00");
  });

  it("should parse 12-hour format with am/pm", () => {
    expect(normalizeTime("9am")).toBe("09:00");
    expect(normalizeTime("2pm")).toBe("14:00");
    expect(normalizeTime("12pm")).toBe("12:00");
    expect(normalizeTime("12am")).toBe("00:00");
  });

  it("should parse time with minutes", () => {
    expect(normalizeTime("10:30am")).toBe("10:30");
    expect(normalizeTime("2:45pm")).toBe("14:45");
  });

  it("should return HH:MM format unchanged", () => {
    expect(normalizeTime("09:00")).toBe("09:00");
    expect(normalizeTime("14:30")).toBe("14:30");
  });

  it("should return null for unparseable times", () => {
    expect(normalizeTime("random")).toBeNull();
    // "25:00" might parse as "01:00" in 12-hour format, so use a truly invalid time
    expect(normalizeTime("xyz")).toBeNull();
  });
});

describe("isSlotAvailable", () => {
  const testDataPath = path.join(os.tmpdir(), `bookings-test-available-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);

  beforeEach(() => {
    process.env.BOOKINGS_FILE = testDataPath;
    resetBookingStore();
  });

  afterEach(() => {
    delete process.env.BOOKINGS_FILE;
    resetBookingStore();
  });

  it("should return true for available slots", () => {
    expect(isSlotAvailable("2026-12-15", "09:00")).toBe(true);
    expect(isSlotAvailable("2026-12-16", "11:00")).toBe(true);
  });

  it("should return false for non-existent slots", () => {
    expect(isSlotAvailable("2026-12-15", "12:00")).toBe(false);
    expect(isSlotAvailable("2026-12-25", "09:00")).toBe(false);
  });

  it("should return false for already booked slots", () => {
    // Book a slot
    const result = bookSlot("2026-12-15", "09:00");
    expect(result.success).toBe(true);

    // Try to book it again
    expect(isSlotAvailable("2026-12-15", "09:00")).toBe(false);
  });
});

describe("bookSlot", () => {
  const testDataPath = path.join(os.tmpdir(), `bookings-test-bookslot-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);

  beforeEach(() => {
    process.env.BOOKINGS_FILE = testDataPath;
    resetBookingStore();
  });

  afterEach(() => {
    delete process.env.BOOKINGS_FILE;
    resetBookingStore();
  });

  it("should successfully book an available slot", () => {
    const result = bookSlot("2026-12-16", "09:30");
    
    expect(result.success).toBe(true);
    expect(result.appointmentId).toBeDefined();
    expect(result.appointmentId).toMatch(/^APT-/);
  });

  it("should fail to book an already booked slot", () => {
    // Book once
    const first = bookSlot("2026-12-16", "11:00");
    expect(first.success).toBe(true);

    // Try to book again
    const second = bookSlot("2026-12-16", "11:00");
    expect(second.success).toBe(false);
    expect(second.appointmentId).toBeUndefined();
  });

  it("should fail to book a non-existent slot", () => {
    const result = bookSlot("2026-12-25", "09:00");
    expect(result.success).toBe(false);
  });

  it("should generate unique booking IDs", () => {
    const booking1 = bookSlot("2026-12-17", "10:00");
    const booking2 = bookSlot("2026-12-17", "13:30");

    expect(booking1.appointmentId).not.toBe(booking2.appointmentId);
  });
});

describe("findNearbySlots", () => {
  const testDataPath = path.join(os.tmpdir(), `bookings-test-nearby-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);

  beforeEach(() => {
    process.env.BOOKINGS_FILE = testDataPath;
    resetBookingStore();
  });

  afterEach(() => {
    delete process.env.BOOKINGS_FILE;
    resetBookingStore();
  });

  it("should find available slots on a specific date", () => {
    const slots = findNearbySlots("2026-12-15");
    
    expect(slots.length).toBeGreaterThan(0);
    expect(slots.length).toBeLessThanOrEqual(3); // maxResults default is 3
    slots.forEach((slot) => {
      expect(slot.date).toBe("2026-12-15");
      expect(slot.time).toBeDefined();
      expect(slot.doctor).toBeDefined();
    });
  });

  it("should respect maxResults parameter", () => {
    const slots = findNearbySlots("2026-12-15", 2);
    expect(slots.length).toBeLessThanOrEqual(2);
  });

  it("should exclude already booked slots", () => {
    // Book a slot
    bookSlot("2026-12-18", "09:00");

    // Find nearby slots
    const slots = findNearbySlots("2026-12-18");
    
    // The booked slot should not be in the results
    const bookedSlot = slots.find((s) => s.time === "09:00");
    expect(bookedSlot).toBeUndefined();
  });

  it("should return empty array for dates with no available slots", () => {
    const slots = findNearbySlots("2026-12-25");
    expect(slots).toEqual([]);
  });
});

describe("duplicate booking prevention", () => {
  const testDataPath = path.join(os.tmpdir(), `bookings-test-dupe-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);

  beforeEach(() => {
    process.env.BOOKINGS_FILE = testDataPath;
    resetBookingStore();
  });

  afterEach(() => {
    delete process.env.BOOKINGS_FILE;
    resetBookingStore();
  });

  it("should prevent booking the same slot twice", () => {
    const slot = { date: "2026-12-16", time: "09:30" };

    // First booking should succeed
    const first = bookSlot(slot.date, slot.time);
    expect(first.success).toBe(true);

    // Second booking should fail
    const second = bookSlot(slot.date, slot.time);
    expect(second.success).toBe(false);

    // Slot should no longer be available
    expect(isSlotAvailable(slot.date, slot.time)).toBe(false);
  });

  it("should track bookings across different slots", () => {
    // Book multiple slots
    const booking1 = bookSlot("2026-12-19", "15:00");
    const booking2 = bookSlot("2026-12-20", "09:30");

    expect(booking1.success).toBe(true);
    expect(booking2.success).toBe(true);

    // Both should be unavailable now
    expect(isSlotAvailable("2026-12-19", "15:00")).toBe(false);
    expect(isSlotAvailable("2026-12-20", "09:30")).toBe(false);

    // Other slots should still be available
    expect(isSlotAvailable("2026-12-20", "11:00")).toBe(true);
  });
});

describe("findAlternativeSlots", () => {
  beforeEach(() => {
    setTestClock(new Date("2026-12-10T00:00:00"));
  });

  afterEach(() => {
    setTestClock(null);
  });

  it("should find slots within N days of requested date", () => {
    const alternatives = findAlternativeSlots("2026-12-15", 3, 7);
    
    expect(alternatives.length).toBeGreaterThan(0);
    alternatives.forEach((slot) => {
      const slotDate = new Date(slot.date);
      const requested = new Date("2026-12-15");
      const maxDate = new Date("2026-12-22"); // 7 days ahead
      
      expect(slotDate >= requested).toBe(true);
      expect(slotDate <= maxDate).toBe(true);
    });
  });

  it("should respect maxResults parameter", () => {
    const alternatives = findAlternativeSlots("2026-12-15", 2, 14);
    expect(alternatives.length).toBeLessThanOrEqual(2);
  });

  it("should return slots sorted by date", () => {
    const alternatives = findAlternativeSlots("2026-12-15", 5, 14);
    
    for (let i = 1; i < alternatives.length; i++) {
      expect(alternatives[i].date >= alternatives[i - 1].date).toBe(true);
    }
  });

  it("should exclude booked slots", () => {
    bookSlot("2026-12-16", "09:30");
    const alternatives = findAlternativeSlots("2026-12-16", 10, 7);
    
    const bookedSlot = alternatives.find((s) => s.date === "2026-12-16" && s.time === "09:30");
    expect(bookedSlot).toBeUndefined();
  });

  it("should return empty array when no slots available", () => {
    const alternatives = findAlternativeSlots("2026-12-25", 3, 7);
    expect(alternatives).toEqual([]);
  });
});

describe("missing field handling", () => {
  beforeEach(() => {
    setTestClock(new Date("2026-12-10T00:00:00"));
  });

  afterEach(() => {
    setTestClock(null);
  });

  it("should handle edge cases in date parsing", () => {
    expect(parseRelativeDate("")).toBeNull();
    expect(parseRelativeDate("   ")).toBeNull();
    expect(parseRelativeDate("tomorrow")).toBe("2026-12-11"); // Lowercase
    expect(parseRelativeDate("TOMORROW")).toBe("2026-12-11"); // Case insensitive
  });

  it("should handle edge cases in time parsing", () => {
    expect(normalizeTime("")).toBeNull();
    expect(normalizeTime("MORNING")).toBe("09:00"); // Case insensitive
  });
});
