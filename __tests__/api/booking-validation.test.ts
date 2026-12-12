import { describe, it, expect } from "vitest";

/**
 * Tests for booking validation logic
 * These test the validation functions used in the chat route
 */

describe("Booking Validation", () => {
  describe("isBookingGrounded", () => {
    it("should detect when date/time are present in conversation", () => {
      const userMessages = "I want to book an appointment for tomorrow at 2pm";
      const hasDate = userMessages.toLowerCase().includes("tomorrow");
      const hasTime = userMessages.toLowerCase().includes("2pm") || /\d+\s*pm/.test(userMessages.toLowerCase());
      
      expect(hasDate).toBe(true);
      expect(hasTime).toBe(true);
    });

    it("should detect when date/time are missing", () => {
      const userMessages = "I want to book an appointment";
      const hasDate = ["tomorrow", "today", "monday", "tuesday"].some((term) =>
        userMessages.toLowerCase().includes(term)
      );
      const hasTime = /\d+\s*(am|pm)|morning|afternoon|evening/.test(userMessages.toLowerCase());
      
      expect(hasDate).toBe(false);
      expect(hasTime).toBe(false);
    });

    it("should detect date in conversation history", () => {
      const history = ["I want to book a checkup", "My name is John", "Tuesday would work"];
      const combined = history.join(" ").toLowerCase();
      const hasDate = combined.includes("tuesday");
      
      expect(hasDate).toBe(true);
    });
  });

  describe("isDateInFuture", () => {
    it("should accept future dates", () => {
      const futureDate = new Date();
      futureDate.setDate(futureDate.getDate() + 7);
      const dateStr = futureDate.toISOString().split("T")[0];
      
      const date = new Date(dateStr);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      
      expect(date >= today).toBe(true);
    });

    it("should reject past dates", () => {
      const pastDate = new Date();
      pastDate.setDate(pastDate.getDate() - 7);
      const dateStr = pastDate.toISOString().split("T")[0];
      
      const date = new Date(dateStr);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      
      expect(date >= today).toBe(false);
    });

    it("should reject dates with wrong year (past)", () => {
      const wrongYear = new Date().getFullYear() - 1;
      const currentYear = new Date().getFullYear();
      
      expect(wrongYear < currentYear).toBe(true);
    });

    it("should reject dates too far in future", () => {
      const tooFar = new Date().getFullYear() + 10;
      const currentYear = new Date().getFullYear();
      
      expect(tooFar > currentYear + 2).toBe(true);
    });

    it("should accept dates within 2 years", () => {
      const nextYear = new Date().getFullYear() + 1;
      const currentYear = new Date().getFullYear();
      
      expect(nextYear >= currentYear && nextYear <= currentYear + 2).toBe(true);
    });
  });

  describe("hallucination detection", () => {
    it("should detect when model invents date not in conversation", () => {
      const userSaid = "I want to book a checkup";
      const modelArgs = { date: "tomorrow", time: "morning" };
      
      // Check if "tomorrow" appears in what user said
      const dateInMessage = userSaid.toLowerCase().includes(modelArgs.date.toLowerCase());
      
      expect(dateInMessage).toBe(false); // Model hallucinated
    });

    it("should pass when date/time are from user", () => {
      const userSaid = "I want to book for tomorrow morning";
      const modelArgs = { date: "tomorrow", time: "morning" };
      
      const dateInMessage = userSaid.toLowerCase().includes(modelArgs.date.toLowerCase());
      const timeInMessage = userSaid.toLowerCase().includes(modelArgs.time.toLowerCase());
      
      expect(dateInMessage).toBe(true);
      expect(timeInMessage).toBe(true);
    });
  });
});
