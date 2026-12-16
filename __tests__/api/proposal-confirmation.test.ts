import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "../../app/api/chat/route";
import { NextRequest } from "next/server";
import { getBookingStore, resetBookingStore } from "../../lib/booking-store";
import { setTestClock } from "../../lib/appointment-slots";
import { reloadBookingSessions } from "../../lib/booking-sessions";
import { resetRateLimits } from "../../lib/rate-limit";
import fs from "fs";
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

const BOOKING_MESSAGE = "Book appointment for John Doe on December 15 at 9am for checkup";

function bookTool(date = "2026-12-15", time = "09:00") {
  return {
    response: "Let me book that for you",
    toolCalls: [
      {
        id: "call_book",
        type: "function" as const,
        function: {
          name: "book_appointment",
          arguments: JSON.stringify({
            patientName: "John Doe",
            date,
            time,
            reason: "checkup",
          }),
        },
      },
    ],
  };
}

function chatRequest(message: string, cookie?: string, history: { role: string; content: string }[] = []) {
  const request = new NextRequest("http://localhost:3000/api/chat", {
    method: "POST",
    body: JSON.stringify({ message, conversationHistory: history }),
  });
  // Node's Request forbids setting the Cookie header, so attach it on Next's cookie jar.
  if (cookie) request.cookies.set("medicare_session", cookie);
  return request;
}

function sessionFrom(response: Response): string {
  const header = response.headers.get("set-cookie") ?? "";
  const match = header.match(/medicare_session=([^;]+)/);
  if (!match) throw new Error(`missing session cookie: ${header}`);
  return match[1];
}

describe("Booking proposals", () => {
  const testDataPath = path.join(
    os.tmpdir(),
    `bookings-test-proposal-${Date.now()}-${Math.random().toString(36).slice(2)}.json`
  );
  const noon = new Date("2026-12-10T20:00:00Z");

  beforeEach(async () => {
    const { generateResponse } = await import("../../lib/rag/llm");
    vi.mocked(generateResponse).mockReset();
    setTestClock(noon);
    resetRateLimits();
    process.env.BOOKINGS_FILE = testDataPath;
    resetBookingStore();
    const sessionsFile = testDataPath.replace(/\.json$/i, "") + ".sessions.json";
    for (const file of [testDataPath, sessionsFile]) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
  });

  afterEach(() => {
    setTestClock(null);
    delete process.env.BOOKINGS_FILE;
    resetBookingStore();
  });

  it("does not invent a slot when the patient only says they want to book", async () => {
    const { generateResponse } = await import("../../lib/rag/llm");
    vi.mocked(generateResponse).mockResolvedValueOnce(bookTool());

    const response = await POST(chatRequest("I want to book"));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.actionTaken).toBeNull();
    expect(data.response).toContain("What day would work");
    expect(generateResponse).not.toHaveBeenCalled();
    expect(getBookingStore().isBooked("2026-12-15", "09:00")).toBe(false);
  });

  it("confirms the latest proposal with yes and treats a second yes as the same booking", async () => {
    const { generateResponse } = await import("../../lib/rag/llm");
    vi.mocked(generateResponse).mockResolvedValueOnce(bookTool());

    const offered = await POST(chatRequest(BOOKING_MESSAGE));
    const offer = await offered.json();
    const session = sessionFrom(offered);
    expect(offer.actionTaken.type).toBe("proposal");
    expect(offer.response).toContain("Shall I book it?");
    expect(getBookingStore().isBooked("2026-12-15", "09:00")).toBe(false);

    const firstYes = await POST(chatRequest("yes", session));
    const booked = await firstYes.json();
    expect(booked.response).toContain("You're booked");
    expect(booked.actionTaken.data.bookingId).toMatch(/^APT-/);
    expect(getBookingStore().isBooked("2026-12-15", "09:00")).toBe(true);

    const secondYes = await POST(chatRequest("yes", session));
    const again = await secondYes.json();
    expect(again.actionTaken.data.bookingId).toBe(booked.actionTaken.data.bookingId);
    expect(again.response).toContain("You're booked");
  });

  it("drops the offer when the patient corrects the day, so yes cannot book the old time", async () => {
    const { generateResponse } = await import("../../lib/rag/llm");
    vi.mocked(generateResponse).mockResolvedValueOnce(bookTool());

    const offered = await POST(chatRequest(BOOKING_MESSAGE));
    const session = sessionFrom(offered);

    const corrected = await POST(chatRequest("Friday instead", session));
    const correction = await corrected.json();
    expect(correction.actionTaken).toBeNull();
    expect(correction.response).toContain("What time would work");

    vi.mocked(generateResponse).mockResolvedValueOnce(bookTool());
    const yes = await POST(chatRequest("yes", session));
    const data = await yes.json();
    expect(data.actionTaken).toBeNull();
    expect(getBookingStore().isBooked("2026-12-15", "09:00")).toBe(false);
  });

  it("does not book from a date and time that only exist in client history", async () => {
    const { generateResponse } = await import("../../lib/rag/llm");
    vi.mocked(generateResponse).mockResolvedValueOnce(bookTool());

    const response = await POST(
      chatRequest("yes", undefined, [
        { role: "user", content: BOOKING_MESSAGE },
        { role: "assistant", content: "Shall I book Tuesday at 9:00 AM?" },
      ])
    );
    const data = await response.json();

    expect(data.actionTaken).toBeNull();
    expect(data.response).toContain("What date and time");
    expect(getBookingStore().isBooked("2026-12-15", "09:00")).toBe(false);
  });

  it("does not pair a later time with a date the patient left behind", async () => {
    const { generateResponse } = await import("../../lib/rag/llm");
    vi.mocked(generateResponse).mockResolvedValue({
      response: "The clinic has a parking lot.",
      toolCalls: undefined,
    });

    const started = await POST(chatRequest("Monday works"));
    const session = sessionFrom(started);
    await POST(chatRequest("What's parking like?", session));

    vi.mocked(generateResponse).mockClear();
    const later = await POST(chatRequest("at 2pm", session));
    const data = await later.json();

    expect(data.actionTaken).toBeNull();
    expect(data.response).toContain("What day would work");
    expect(generateResponse).not.toHaveBeenCalled();
    expect(getBookingStore().isBooked("2026-12-14", "14:00")).toBe(false);
  });

  it("does not book an expired proposal", async () => {
    const { generateResponse } = await import("../../lib/rag/llm");
    vi.mocked(generateResponse).mockResolvedValueOnce(bookTool());

    const offered = await POST(chatRequest(BOOKING_MESSAGE));
    const session = sessionFrom(offered);

    setTestClock(new Date(noon.getTime() + 11 * 60 * 1000));
    const yes = await POST(chatRequest("yes", session));
    const data = await yes.json();

    expect(data.actionTaken).toBeNull();
    expect(data.response).toContain("That offer expired");
    expect(getBookingStore().isBooked("2026-12-15", "09:00")).toBe(false);
  });

  it("reloads an unexpired proposal after the process memory is cleared", async () => {
    const { generateResponse } = await import("../../lib/rag/llm");
    vi.mocked(generateResponse).mockResolvedValueOnce(bookTool());

    const offered = await POST(chatRequest(BOOKING_MESSAGE));
    const session = sessionFrom(offered);
    reloadBookingSessions();

    const yes = await POST(chatRequest("yes", session));
    const data = await yes.json();
    expect(data.response).toContain("You're booked");
    expect(data.actionTaken.type).toBe("appointment");
    expect(getBookingStore().isBooked("2026-12-15", "09:00")).toBe(true);
  });

  it("asks for a clock time when the patient says morning", async () => {
    const { generateResponse } = await import("../../lib/rag/llm");
    vi.mocked(generateResponse).mockResolvedValueOnce(bookTool());

    const response = await POST(chatRequest("Tuesday morning would be perfect"));
    const data = await response.json();

    expect(data.actionTaken).toBeNull();
    expect(data.response).toContain("What time would work");
    expect(data.response).not.toContain("9:00");
    expect(generateResponse).not.toHaveBeenCalled();
    expect(getBookingStore().isBooked("2026-12-15", "09:00")).toBe(false);
  });
});
