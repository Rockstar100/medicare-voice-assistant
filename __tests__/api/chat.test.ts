import { describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "../../app/api/chat/route";
import { clearDatabaseForTests } from "../../lib/db/client";
import { resetRateLimits } from "../../lib/rate-limit";

describe("POST /api/chat without scheduling storage", () => {
  beforeEach(() => {
    clearDatabaseForTests();
    delete process.env.DATABASE_URL;
    resetRateLimits();
  });

  it("answers a clinic question from the documents", async () => {
    const request = new NextRequest("http://127.0.0.1:3000/api/chat", {
      method: "POST",
      headers: { host: "127.0.0.1:3000", "content-type": "application/json" },
      body: JSON.stringify({ message: "What is your phone number?" }),
    });
    const response = await POST(request);
    const data = await response.json();
    expect(response.status).toBe(200);
    expect(data.persistence).toBe("not_configured");
    expect(data.response).toMatch(/415/);
    expect(data.card).toBeNull();
  });

  it("does not confirm a booking when storage is not configured", async () => {
    const request = new NextRequest("http://127.0.0.1:3000/api/chat", {
      method: "POST",
      headers: { host: "127.0.0.1:3000", "content-type": "application/json" },
      body: JSON.stringify({ message: "Book me Friday at 10:30. My name is Alex Rivera." }),
    });
    const response = await POST(request);
    const data = await response.json();
    expect(data.persistence).toBe("not_configured");
    expect(data.response).toMatch(/can't confirm an appointment/);
    expect(data.response).not.toMatch(/you're booked/i);
  });

  it("rejects an empty message", async () => {
    const request = new NextRequest("http://127.0.0.1:3000/api/chat", {
      method: "POST",
      headers: { host: "127.0.0.1:3000", "content-type": "application/json" },
      body: JSON.stringify({ message: "   " }),
    });
    const response = await POST(request);
    expect(response.status).toBe(400);
  });
});
