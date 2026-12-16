import { describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "../../app/api/appointment/route";
import { clearDatabaseForTests } from "../../lib/db/client";
import { resetRateLimits } from "../../lib/rate-limit";

describe("Appointment API without storage", () => {
  beforeEach(() => {
    clearDatabaseForTests();
    delete process.env.DATABASE_URL;
    resetRateLimits();
  });

  it("does not list imaginary slots", async () => {
    const response = await GET(new NextRequest("http://127.0.0.1:3000/api/appointment"));
    expect(response.status).toBe(503);
    const data = await response.json();
    expect(data.persistence).toBe("not_configured");
  });

  it("does not book from a direct post", async () => {
    const response = await POST(
      new NextRequest("http://127.0.0.1:3000/api/appointment", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ date: "2026-12-16", time: "09:30", patientName: "Alice Johnson" }),
      })
    );
    expect(response.status).toBe(503);
    const data = await response.json();
    expect(data.persistence).toBe("not_configured");
    expect(data.confirmation).toBeUndefined();
  });
});
