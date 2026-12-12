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
      content: "Hours and appointment information",
      source: "hours-and-appointments",
      score: 0.9,
    },
  ]),
}));

vi.mock("../../lib/rag/llm", () => ({
  generateResponse: vi.fn(),
}));

describe("Tool Handling", () => {
  const testDataPath = path.join(os.tmpdir(), `bookings-test-tool-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);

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
              patientName: "John Doe",
              date: "2026-12-15",
              time: "09:00",
              reason: "checkup",
            }),
          },
        },
      ],
    });

    console.log("User message: Book appointment for John Doe on December 15 at 9am for checkup");
    console.log("Conversation history length: 0");

    const request = new NextRequest("http://localhost:3000/api/chat", {
      method: "POST",
      body: JSON.stringify({
        message: "Book appointment for John Doe on December 15 at 9am for checkup",
        conversationHistory: [],
      }),
    });

    const response = await POST(request);
    const data = await response.json();

    console.log("\nGenerated response:", data.response);
    console.log("Tool calls:", data.actionTaken);

    expect(response.status).toBe(200);
    expect(data.actionTaken).toMatchObject({
      type: "appointment",
      data: {
        patientName: "John Doe",
        date: "2026-12-15",
        time: "09:00",
        reason: "checkup",
        bookingId: expect.stringMatching(/^APT-/),
      },
    });
    expect(data.response).toContain("booked your appointment");
  });

  it("should refuse a booking time the user did not say", async () => {
    const { generateResponse } = await import("../../lib/rag/llm");

    vi.mocked(generateResponse).mockResolvedValueOnce({
      response: "Let me book that for you",
      toolCalls: [
        {
          id: "call_999",
          type: "function",
          function: {
            name: "book_appointment",
            arguments: JSON.stringify({
              patientName: "John Doe",
              date: "2026-12-15",
              time: "14:00",
              reason: "checkup",
            }),
          },
        },
      ],
    });

    const request = new NextRequest("http://localhost:3000/api/chat", {
      method: "POST",
      body: JSON.stringify({
        message: "Book appointment for John Doe on December 15 at 9am for checkup",
        conversationHistory: [],
      }),
    });

    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.actionTaken).toBeNull();
    expect(data.response).toContain("What date and time");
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
              reason: "Billing inquiry",
            }),
          },
        },
      ],
    });

    const request = new NextRequest("http://localhost:3000/api/chat", {
      method: "POST",
      body: JSON.stringify({
        message: "I have a billing question",
        conversationHistory: [],
      }),
    });

    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.actionTaken).toMatchObject({
      type: "transfer",
      data: {
        reason: "Billing inquiry",
      },
    });
    expect(data.response).toContain("transfer you");
  });

  it("should handle check_hours tool call", async () => {
    const { generateResponse } = await import("../../lib/rag/llm");

    vi.mocked(generateResponse).mockResolvedValueOnce({
      response: "Our clinic is open Monday-Friday 8AM-6PM",
      toolCalls: [
        {
          id: "call_789",
          type: "function",
          function: {
            name: "check_hours",
            arguments: "{}",
          },
        },
      ],
    });

    const request = new NextRequest("http://localhost:3000/api/chat", {
      method: "POST",
      body: JSON.stringify({
        message: "What are your hours?",
        conversationHistory: [],
      }),
    });

    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.response).toContain("Monday-Friday 8AM-6PM");
  });

  it("should handle message without tool calls", async () => {
    const { generateResponse } = await import("../../lib/rag/llm");

    vi.mocked(generateResponse).mockResolvedValueOnce({
      response: "Yes, we accept most major insurance plans.",
      toolCalls: undefined,
    });

    const request = new NextRequest("http://localhost:3000/api/chat", {
      method: "POST",
      body: JSON.stringify({
        message: "Do you accept insurance?",
        conversationHistory: [],
      }),
    });

    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.response).toBe("Yes, we accept most major insurance plans.");
    expect(data.actionTaken).toBeNull();
  });

  it("should offer an alternative slot when the requested one is taken", async () => {
    const { generateResponse } = await import("../../lib/rag/llm");
    const { bookSlot } = await import("../../lib/appointment-slots");
    expect(bookSlot("2026-12-17", "11:00").success).toBe(true);

    vi.mocked(generateResponse).mockResolvedValueOnce({
      response: "Let me book that for you",
      toolCalls: [
        {
          id: "call_alt",
          type: "function",
          function: {
            name: "book_appointment",
            arguments: JSON.stringify({
              patientName: "John Doe",
              date: "2026-12-17",
              time: "11:00",
              reason: "checkup",
            }),
          },
        },
      ],
    });

    const request = new NextRequest("http://localhost:3000/api/chat", {
      method: "POST",
      body: JSON.stringify({
        message: "Book me for December 17 at 11am, my name is John Doe, for a checkup",
        conversationHistory: [],
      }),
    });

    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.actionTaken).toBeNull();
    expect(data.response).toContain("that time isn't available");
    expect(data.response).toMatch(/December 17 at (10:30|11:30) AM/);
  });

  it("should not log the patient's message or booking details", async () => {
    const { generateResponse } = await import("../../lib/rag/llm");
    vi.mocked(generateResponse).mockResolvedValueOnce({
      response: "Let me book that for you",
      toolCalls: [
        {
          id: "call_log",
          type: "function",
          function: {
            name: "book_appointment",
            arguments: JSON.stringify({
              patientName: "Zelda Fitzgerald",
              date: "2026-12-16",
              time: "10:00",
              reason: "knee pain",
            }),
          },
        },
      ],
    });
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const request = new NextRequest("http://localhost:3000/api/chat", {
      method: "POST",
      body: JSON.stringify({
        message: "Book Zelda Fitzgerald on December 16 at 10am for knee pain",
        conversationHistory: [],
      }),
    });
    const response = await POST(request);
    expect(response.status).toBe(200);

    const logged = JSON.stringify(logSpy.mock.calls);
    logSpy.mockRestore();
    expect(logged).not.toContain("Zelda");
    expect(logged).not.toContain("knee pain");
  });

  it("should return 429 when one IP sends too many chat requests", async () => {
    const { generateResponse } = await import("../../lib/rag/llm");
    vi.mocked(generateResponse).mockResolvedValue({ response: "Hello", toolCalls: undefined });

    let last: Response | undefined;
    for (let i = 0; i < 21; i++) {
      last = await POST(
        new NextRequest("http://localhost:3000/api/chat", {
          method: "POST",
          headers: { "x-forwarded-for": "198.51.100.20" },
          body: JSON.stringify({ message: "Hi", conversationHistory: [] }),
        })
      );
    }
    expect(last?.status).toBe(429);
    expect(last?.headers.get("Retry-After")).toBeTruthy();
  });
});
