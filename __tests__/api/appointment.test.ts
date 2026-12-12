import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { POST, GET } from "../../app/api/appointment/route";
import { NextRequest } from "next/server";
import { resetBookingStore, createTestStore } from "../../lib/booking-store";
import { setTestClock } from "../../lib/appointment-slots";
import { resetRateLimits } from "../../lib/rate-limit";
import os from "os";
import path from "path";

describe("POST /api/appointment", () => {
  const testDataPath = path.join(os.tmpdir(), `bookings-test-appt-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);

  beforeEach(() => {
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

  it("should save patientName and reason in booking", async () => {
    const request = new NextRequest("http://localhost:3000/api/appointment", {
      method: "POST",
      body: JSON.stringify({
        date: "2026-12-16",
        time: "09:30",
        patientName: "Alice Johnson",
        reason: "Annual physical",
      }),
    });

    const response = await POST(request);
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.appointmentId).toMatch(/^APT-/);
    expect(data.patientName).toBe("Alice Johnson");
    expect(data.reason).toBe("Annual physical");

    // Verify the booking was saved with correct data
    const store = createTestStore(testDataPath);
    if (store.getBackend() === "file") {
      const fs = await import("fs");
      const bookings = JSON.parse(fs.readFileSync(testDataPath, "utf8"));
      expect(bookings).toHaveLength(1);
      expect(bookings[0].patientName).toBe("Alice Johnson");
      expect(bookings[0].reason).toBe("Annual physical");
    }
  });

  it("should reject double booking", async () => {
    // First booking
    const request1 = new NextRequest("http://localhost:3000/api/appointment", {
      method: "POST",
      body: JSON.stringify({
        date: "2026-12-16",
        time: "11:00",
        patientName: "Bob Smith",
        reason: "Checkup",
      }),
    });

    const response1 = await POST(request1);
    expect(response1.status).toBe(200);

    // Try to book the same slot
    const request2 = new NextRequest("http://localhost:3000/api/appointment", {
      method: "POST",
      body: JSON.stringify({
        date: "2026-12-16",
        time: "11:00",
        patientName: "Carol White",
        reason: "Followup",
      }),
    });

    const response2 = await POST(request2);
    const data2 = await response2.json();

    expect(response2.status).toBe(409);
    expect(data2.error).toBe("Requested time slot is not available");
  });

  function book(body: Record<string, string>, ip = "203.0.113.5") {
    return POST(
      new NextRequest("http://localhost:3000/api/appointment", {
        method: "POST",
        headers: { "x-forwarded-for": ip },
        body: JSON.stringify({ patientName: "Test Patient", reason: "Checkup", ...body }),
      })
    );
  }

  it("rejects a date in the past with 409", async () => {
    const response = await book({ date: "2026-12-09", time: "09:00" });
    expect(response.status).toBe(409);
  });

  it("rejects times outside the clinic schedule with 409", async () => {
    expect((await book({ date: "2026-12-16", time: "03:17" })).status).toBe(409); // invented
    expect((await book({ date: "2026-12-16", time: "18:00" })).status).toBe(409); // closing time
    expect((await book({ date: "2026-12-13", time: "10:00" })).status).toBe(409); // Sunday
    expect((await book({ date: "2026-12-19", time: "15:00" })).status).toBe(409); // after Saturday hours
    expect((await book({ date: "2026-12-25", time: "10:00" })).status).toBe(409); // holiday
  });

  it("rejects dates beyond the booking window with 409", async () => {
    const response = await book({ date: "2026-12-30", time: "10:00" });
    expect(response.status).toBe(409);
  });

  it("books any generated slot, including ones the old fixed list never had", async () => {
    const response = await book({ date: "2026-12-22", time: "16:30" });
    expect(response.status).toBe(200);
    expect((await book({ date: "2026-12-22", time: "16:30" })).status).toBe(409);
  });

  it("requires a date and a time", async () => {
    expect((await book({ time: "10:00" })).status).toBe(400);
  });

  it("lists slots from a rolling window", async () => {
    const response = await GET(
      new NextRequest("http://localhost:3000/api/appointment", {
        headers: { "x-forwarded-for": "203.0.113.9" },
      })
    );
    const data = await response.json();
    const dates = new Set(data.availableSlots.map((slot: { date: string }) => slot.date));
    expect(dates.has("2026-12-10")).toBe(true);
    expect(dates.has("2026-12-23")).toBe(true);
    expect(dates.has("2026-12-13")).toBe(false); // Sunday
    expect(dates.has("2026-12-24")).toBe(false); // outside the window
  });

  it("returns 429 once an IP sends too many booking requests", async () => {
    let last: Response | undefined;
    for (let i = 0; i < 11; i++) {
      last = await book({ date: "2026-12-09", time: "09:00" }, "198.51.100.7");
    }
    expect(last?.status).toBe(429);
    expect(last?.headers.get("Retry-After")).toBeTruthy();

    // A different IP is not affected
    const other = await book({ date: "2026-12-09", time: "09:00" }, "198.51.100.8");
    expect(other.status).toBe(409);
  });
});
