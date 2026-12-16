import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "../../app/api/chat/route";
import { NextRequest } from "next/server";
import { resetBookingStore } from "../../lib/booking-store";
import { setTestClock } from "../../lib/appointment-slots";
import { resetRateLimits } from "../../lib/rate-limit";
import os from "os";
import path from "path";

vi.mock("../../lib/rag/vector-store", () => ({
  retrieveRelevantContext: vi.fn().mockResolvedValue([
    {
      content: "Clinic hours are Monday-Friday 8AM-6PM",
      source: "hours-and-appointments",
      score: 0.95,
    },
  ]),
}));

vi.mock("../../lib/rag/llm", () => ({
  generateResponse: vi.fn().mockResolvedValue({
    response: "Our clinic is open Monday through Friday, 8AM to 6PM.",
    toolCalls: undefined,
  }),
}));

describe("Chat API", () => {
  const testDataPath = path.join(os.tmpdir(), `bookings-test-chat-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);

  beforeEach(() => {
    vi.clearAllMocks();
    setTestClock(new Date("2026-12-10T20:00:00Z")); // noon in the clinic timezone
    resetRateLimits();
    process.env.BOOKINGS_FILE = testDataPath;
    resetBookingStore();
  });

  afterEach(() => {
    setTestClock(null);
    delete process.env.BOOKINGS_FILE;
    resetBookingStore();
  });

  it("should return error for missing message", async () => {
    const request = new NextRequest("http://localhost:3000/api/chat", {
      method: "POST",
      body: JSON.stringify({}),
    });

    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.error).toBe("Message is required");
  });

  it("should process a valid message", async () => {
    const request = new NextRequest("http://localhost:3000/api/chat", {
      method: "POST",
      body: JSON.stringify({ message: "What are your hours?" }),
    });

    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data).toHaveProperty("response");
    expect(data).toHaveProperty("sources");
    expect(Array.isArray(data.sources)).toBe(true);
  });

  it("should handle appointment booking tool call", async () => {
    const { generateResponse } = await import("../../lib/rag/llm");

    vi.mocked(generateResponse).mockResolvedValueOnce({
      response: "Let me book that for you",
      toolCalls: [
        {
          id: "call_123",
          type: "function",
          function: {
            name: "book_appointment",
            arguments: JSON.stringify({
              patientName: "John Smith",
              date: "2026-12-15",
              time: "09:00",
              reason: "checkup",
            }),
          },
        },
      ],
    });

    const request = new NextRequest("http://localhost:3000/api/chat", {
      method: "POST",
      body: JSON.stringify({
        message: "Book appointment for John Smith on December 15 at 9am for checkup",
        conversationHistory: [],
      }),
    });

    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.response).toContain("Shall I book it?");
    expect(data.actionTaken).toMatchObject({
      type: "proposal",
      data: {
        patientName: "John Smith",
        date: "2026-12-15",
        time: "09:00",
      },
    });

    const session = response.headers.get("set-cookie")?.match(/medicare_session=([^;]+)/)?.[1];
    const yesRequest = new NextRequest("http://localhost:3000/api/chat", {
      method: "POST",
      body: JSON.stringify({ message: "yes" }),
    });
    if (session) yesRequest.cookies.set("medicare_session", session);
    const yes = await POST(yesRequest);
    const booked = await yes.json();
    expect(booked.response).toContain("You're booked");
    expect(booked.actionTaken).toMatchObject({
      type: "appointment",
      data: {
        patientName: "John Smith",
        bookingId: expect.stringMatching(/^APT-/),
      },
    });
  });

  it("should handle transfer to human tool call", async () => {
    const { generateResponse } = await import("../../lib/rag/llm");

    vi.mocked(generateResponse).mockResolvedValueOnce({
      response: "Let me transfer you",
      toolCalls: [
        {
          id: "call_456",
          type: "function",
          function: {
            name: "transfer_to_human",
            arguments: JSON.stringify({
              reason: "complex medical question",
            }),
          },
        },
      ],
    });

    const request = new NextRequest("http://localhost:3000/api/chat", {
      method: "POST",
      body: JSON.stringify({ message: "I need to speak to someone" }),
    });

    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.response).toContain("transfer");
    expect(data.actionTaken).toMatchObject({
      type: "transfer",
    });
  });
});
