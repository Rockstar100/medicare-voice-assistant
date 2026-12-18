import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { POST as login } from "../../app/api/auth/login/route";
import { GET as me } from "../../app/api/auth/me/route";
import { POST as register } from "../../app/api/auth/register/route";
import { POST as verify } from "../../app/api/auth/verify/route";
import { GET as listBookings } from "../../app/api/bookings/route";
import { GET as listUsers, PATCH as updateUser } from "../../app/api/users/route";
import { POST as chat } from "../../app/api/chat/route";
import { AUTH_COOKIE, createSessionToken } from "../../lib/auth/session";
import { DOCTORS } from "../../lib/clinic/catalog";
import { clearDatabaseForTests, createMemoryDatabase, setDatabaseForTests, type Db } from "../../lib/db/client";
import { prepareDatabase } from "../../lib/db/migrate";
import { resetRateLimits } from "../../lib/rate-limit";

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
  let database: Db;

  beforeEach(async () => {
    resetRateLimits();
    database = await createMemoryDatabase();
    setDatabaseForTests(database);
    await prepareDatabase(database);
    for (const [id, name, email, role] of [
      ["usr_patient", "Ava Patel", "patient@medicare.clinic", "patient"],
      ["usr_desk", "Sam Ortiz", "desk@medicare.clinic", "receptionist"],
      ["usr_admin", "Riley Chen", "admin@medicare.clinic", "admin"],
    ]) {
      await database.query(
        `INSERT INTO app_users (id, email, name, role, salt, password_hash, email_verified_at)
         VALUES ($1, $2, $3, $4, 'salt', 'hash', now())`,
        [id, email, name, role]
      );
    }
  });

  afterEach(async () => {
    clearDatabaseForTests();
    await database.close();
    delete process.env.AUTH_DEV_CODE;
  });

  it("creates an account, confirms the email, then signs in with the password", async () => {
    process.env.AUTH_DEV_CODE = "123456";
    const post = (url: string, body: object) =>
      request(`http://localhost:3000${url}`, undefined, { method: "POST", body: JSON.stringify(body) });

    const created = await register(post("/api/auth/register", { email: "New.Person@Example.com", name: "New Person", password: "longenough1" }));
    expect(created.status).toBe(200);

    const early = await login(post("/api/auth/login", { email: "new.person@example.com", password: "longenough1" }));
    expect(early.status).toBe(403);
    expect((await early.json()).needsCode).toBe(true);

    const wrong = await verify(post("/api/auth/verify", { email: "new.person@example.com", code: "000000" }));
    expect(wrong.status).toBe(400);

    const confirmed = await verify(post("/api/auth/verify", { email: "new.person@example.com", code: "123456" }));
    expect(confirmed.status).toBe(200);
    expect(confirmed.headers.get("set-cookie")).toContain("medicare_auth=");
    expect((await confirmed.json()).user.role).toBe("patient");

    const ok = await login(post("/api/auth/login", { email: "new.person@example.com", password: "longenough1" }));
    expect(ok.status).toBe(200);
    const bad = await login(post("/api/auth/login", { email: "new.person@example.com", password: "nope" }));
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
    const sessionId = "11111111-1111-4111-8111-111111111111";
    const now = new Date().toISOString();
    await database.query(
      `INSERT INTO sessions (id, created_at, last_seen_at, expires_at) VALUES ($1, $2, $2, $2)`,
      [sessionId, now]
    );
    const base = Date.now();
    for (const [id, name, owner, time, offset] of [
      ["22222222-2222-4222-8222-222222222222", "Ava Patel", "usr_patient", "09:30", 0],
      ["33333333-3333-4333-8333-333333333333", "Walk in", "usr_desk", "10:00", 60],
    ] as const) {
      const starts = new Date(base + offset * 60_000).toISOString();
      const ends = new Date(base + (offset + 30) * 60_000).toISOString();
      await database.query(
        `INSERT INTO proposals (
          id, session_id, revision, draft_revision, doctor_id, visit_type, duration_minutes,
          local_date, local_time, patient_name, phase, status, expires_at, created_at
        ) VALUES ($1,$2,1,1,$3,'follow_up',30,'2026-12-16',$4,$5,'ready','booked',$6,$6)`,
        [id, sessionId, DOCTORS[0].id, time, name, now]
      );
      await database.query(
        `INSERT INTO appointments (
          id, session_id, proposal_id, doctor_id, patient_name, visit_type,
          local_date, local_time, starts_at, ends_at, status, idempotency_key, created_at, booked_by
        ) VALUES ($1,$2,$3,$4,$5,'follow_up','2026-12-16',$6,$7,$8,'booked',$9,$7,$10)`,
        [`APT-${time}`, sessionId, id, DOCTORS[0].id, name, time, starts, ends, `key-${time}`, owner]
      );
    }

    const own = await listBookings(request("http://localhost:3000/api/bookings", "patient"));
    const ownBody = await own.json();
    expect(own.status).toBe(200);
    expect(ownBody.bookings).toHaveLength(1);
    expect(ownBody.bookings[0].patientName).toBe("Ava Patel");
    expect(ownBody.bookings[0].doctorName).toContain("Dr.");
    expect(ownBody.bookings[0].date).toBe("2026-12-16");
    expect(ownBody.bookings[0].time).toBe("09:30");

    const ownDesk = await listBookings(request("http://localhost:3000/api/bookings?mine=1", "receptionist"));
    const ownDeskBody = await ownDesk.json();
    expect(ownDeskBody.bookings).toHaveLength(1);
    expect(ownDeskBody.bookings[0].patientName).toBe("Walk in");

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

    // The cookie carries the role, so the promoted person picks up the new role from the refreshed cookie.
    const refreshed = /medicare_auth=([^;]+)/.exec(current.headers.get("set-cookie") ?? "")?.[1] ?? "";
    const asAdmin = (url: string, init: { method?: string; body?: string }) => {
      const req = request(url, undefined, init);
      req.cookies.set(AUTH_COOKIE, decodeURIComponent(refreshed));
      return req;
    };
    const demoted = await updateUser(
      asAdmin("http://localhost:3000/api/users", {
        method: "PATCH",
        body: JSON.stringify({ userId: "usr_admin", role: "patient" }),
      })
    );
    expect(demoted.status).toBe(200);

    const stuck = await updateUser(
      asAdmin("http://localhost:3000/api/users", {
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
