import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { POST as login } from "../../app/api/auth/login/route";
import { GET as me } from "../../app/api/auth/me/route";
import { POST as book } from "../../app/api/appointment/route";
import { GET as listBookings } from "../../app/api/bookings/route";
import { GET as listUsers, PATCH as updateUser } from "../../app/api/users/route";
import { POST as chat } from "../../app/api/chat/route";
import { AUTH_COOKIE, createSessionToken } from "../../lib/auth/session";
import { resetUsers } from "../../lib/auth/users";
import { resetBookingStore } from "../../lib/booking-store";
import { setTestClock } from "../../lib/appointment-slots";
import { resetRateLimits } from "../../lib/rate-limit";
import os from "os";
import path from "path";

function request(
  url: string,
  role?: "patient" | "receptionist" | "admin",
  init: { method?: string; body?: string } = {}
) {
  const headers = new Headers();
  headers.set("x-test-auth", "none");
  const req = new NextRequest(url, { method: init.method, body: init.body, headers });
  if (role) {
    const ids = { patient: "usr_patient", receptionist: "usr_desk", admin: "usr_admin" };
    const names = { patient: "Ava Patel", receptionist: "Sam Ortiz", admin: "Riley Chen" };
    const emails = {
      patient: "patient@medicare.clinic",
      receptionist: "desk@medicare.clinic",
      admin: "admin@medicare.clinic",
    };
    req.cookies.set(
      AUTH_COOKIE,
      createSessionToken({
        userId: ids[role],
        email: emails[role],
        name: names[role],
        role,
      })
    );
  }
  return req;
}

describe("auth and roles", () => {
  const testDataPath = path.join(
    os.tmpdir(),
    `bookings-test-auth-${Date.now()}-${Math.random().toString(36).slice(2)}.json`
  );

  beforeEach(() => {
    setTestClock(new Date("2026-12-10T20:00:00Z"));
    resetRateLimits();
    resetUsers();
    process.env.BOOKINGS_FILE = testDataPath;
    resetBookingStore();
  });

  afterEach(() => {
    setTestClock(null);
    delete process.env.BOOKINGS_FILE;
    resetBookingStore();
    resetUsers();
  });

  it("signs in a demo patient and rejects a bad password", async () => {
    const ok = await login(
      request("http://localhost:3000/api/auth/login", undefined, {
        method: "POST",
        body: JSON.stringify({ email: "patient@medicare.clinic", password: "patient123" }),
      })
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get("set-cookie")).toContain("medicare_auth=");
    const body = await ok.json();
    expect(body.user.role).toBe("patient");

    const bad = await login(
      request("http://localhost:3000/api/auth/login", undefined, {
        method: "POST",
        body: JSON.stringify({ email: "patient@medicare.clinic", password: "nope" }),
      })
    );
    expect(bad.status).toBe(401);
  });

  it("refuses chat without a session", async () => {
    const response = await chat(
      request("http://localhost:3000/api/chat", undefined, {
        method: "POST",
        body: JSON.stringify({ message: "hours" }),
      })
    );
    expect(response.status).toBe(401);
  });

  it("lets a patient see only their booking and a receptionist see all", async () => {
    const first = await book(
      request("http://localhost:3000/api/appointment", "patient", {
        method: "POST",
        body: JSON.stringify({
          date: "2026-12-16",
          time: "09:30",
          patientName: "Ava Patel",
          reason: "Physical",
        }),
      })
    );
    expect(first.status).toBe(200);

    const second = await book(
      request("http://localhost:3000/api/appointment", "receptionist", {
        method: "POST",
        body: JSON.stringify({
          date: "2026-12-16",
          time: "10:00",
          patientName: "Walk in",
          reason: "Cough",
        }),
      })
    );
    expect(second.status).toBe(200);

    const own = await listBookings(request("http://localhost:3000/api/bookings", "patient"));
    const ownBody = await own.json();
    expect(own.status).toBe(200);
    expect(ownBody.bookings).toHaveLength(1);
    expect(ownBody.bookings[0].patientName).toBe("Ava Patel");

    const all = await listBookings(request("http://localhost:3000/api/bookings", "receptionist"));
    const allBody = await all.json();
    expect(allBody.bookings).toHaveLength(2);
  });

  it("lets an admin change roles and keeps the last admin", async () => {
    const denied = await updateUser(
      request("http://localhost:3000/api/users", "patient", {
        method: "PATCH",
        body: JSON.stringify({ userId: "usr_desk", role: "admin" }),
      })
    );
    expect(denied.status).toBe(403);

    const promoted = await updateUser(
      request("http://localhost:3000/api/users", "admin", {
        method: "PATCH",
        body: JSON.stringify({ userId: "usr_desk", role: "admin" }),
      })
    );
    expect(promoted.status).toBe(200);

    const current = await me(request("http://localhost:3000/api/auth/me", "receptionist"));
    const currentBody = await current.json();
    expect(currentBody.user.role).toBe("admin");
    expect(currentBody.permissions.manageUsers).toBe(true);

    const demoted = await updateUser(
      request("http://localhost:3000/api/users", "receptionist", {
        method: "PATCH",
        body: JSON.stringify({ userId: "usr_admin", role: "patient" }),
      })
    );
    expect(demoted.status).toBe(200);

    const stuck = await updateUser(
      request("http://localhost:3000/api/users", "receptionist", {
        method: "PATCH",
        body: JSON.stringify({ userId: "usr_desk", role: "patient" }),
      })
    );
    expect(stuck.status).toBe(400);
    expect(await listUsers(request("http://localhost:3000/api/users", "patient")).then((r) => r.status)).toBe(
      403
    );
  });
});
