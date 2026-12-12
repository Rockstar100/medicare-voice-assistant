import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { POST } from "../../app/api/appointment/route";
import { NextRequest } from "next/server";
import { resetBookingStore, createTestStore } from "../../lib/booking-store";
import os from "os";
import path from "path";

describe("POST /api/appointment", () => {
  const testDataPath = path.join(os.tmpdir(), `bookings-test-appt-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);

  beforeEach(() => {
    process.env.BOOKINGS_FILE = testDataPath;
    resetBookingStore();
  });

  afterEach(() => {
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
});
