import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listAccounts, registerAccount, roleForEmail, signIn, updateAccountRole, verifyEmailCode } from "../../lib/auth/accounts";
import { createMemoryDatabase, type Db } from "../../lib/db/client";
import { prepareDatabase } from "../../lib/db/migrate";

let db: Db;
let lastCode = "";
const mailer = async (_to: string, code: string) => {
  lastCode = code;
};

beforeEach(async () => {
  db = await createMemoryDatabase();
  await prepareDatabase(db);
  lastCode = "";
});

afterEach(async () => {
  await db.close();
});

describe("accounts verified by email", () => {
  it("does not let anyone sign in before the email is confirmed", async () => {
    await registerAccount(db, { email: "sam@example.com", name: "Sam", password: "password1" }, mailer);
    const result = await signIn(db, "sam@example.com", "password1", mailer);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.needsCode).toBe(true);
  });

  it("confirms with the emailed code and then signs in", async () => {
    await registerAccount(db, { email: "sam@example.com", name: "Sam", password: "password1" }, mailer);
    expect(lastCode).toMatch(/^\d{6}$/);
    const verified = await verifyEmailCode(db, "SAM@example.com", lastCode);
    expect(verified.ok).toBe(true);
    const signedIn = await signIn(db, "sam@example.com", "password1", mailer);
    expect(signedIn.ok && signedIn.user.name).toBe("Sam");
  });

  it("rejects a wrong code and locks the code after five wrong tries", async () => {
    await registerAccount(db, { email: "sam@example.com", name: "Sam", password: "password1" }, mailer);
    const real = lastCode;
    const wrong = real === "111111" ? "222222" : "111111";
    for (let i = 0; i < 5; i += 1) expect((await verifyEmailCode(db, "sam@example.com", wrong)).ok).toBe(false);
    const locked = await verifyEmailCode(db, "sam@example.com", real);
    expect(locked.ok).toBe(false);
    expect(!locked.ok && locked.error).toMatch(/Too many/);
  });

  it("rejects an expired code", async () => {
    await registerAccount(db, { email: "sam@example.com", name: "Sam", password: "password1" }, mailer);
    await db.query(`UPDATE email_codes SET expires_at = '2000-01-01T00:00:00Z'`);
    const result = await verifyEmailCode(db, "sam@example.com", lastCode);
    expect(!result.ok && result.error).toMatch(/expired/);
  });

  it("refuses a second account for the same confirmed email", async () => {
    await registerAccount(db, { email: "sam@example.com", name: "Sam", password: "password1" }, mailer);
    await verifyEmailCode(db, "sam@example.com", lastCode);
    const again = await registerAccount(db, { email: "sam@example.com", name: "Other", password: "password2" }, mailer);
    expect(again.ok).toBe(false);
  });

  it("rejects a bad email and a short password", async () => {
    expect((await registerAccount(db, { email: "nope", name: "Sam", password: "password1" }, mailer)).ok).toBe(false);
    expect((await registerAccount(db, { email: "sam@example.com", name: "Sam", password: "short" }, mailer)).ok).toBe(false);
  });

  it("gives the role from the clinic's lists, and patient to everyone else", () => {
    const env = { ADMIN_EMAILS: "Boss@clinic.com", STAFF_EMAILS: "desk@clinic.com, nurse@clinic.com" };
    expect(roleForEmail("boss@clinic.com", env)).toBe("admin");
    expect(roleForEmail("NURSE@clinic.com", env)).toBe("receptionist");
    expect(roleForEmail("someone@example.com", env)).toBe("patient");
  });

  it("keeps the last admin", async () => {
    const saved = process.env.ADMIN_EMAILS;
    process.env.ADMIN_EMAILS = "";
    try {
      await registerAccount(db, { email: "a@example.com", name: "A", password: "password1" }, mailer);
      await verifyEmailCode(db, "a@example.com", lastCode);
      const [only] = await listAccounts(db);
      await db.query(`UPDATE app_users SET role = 'admin'`);
      const result = await updateAccountRole(db, only.id, "patient");
      expect("error" in result && result.error).toMatch(/at least one admin/);
    } finally {
      if (saved === undefined) delete process.env.ADMIN_EMAILS;
      else process.env.ADMIN_EMAILS = saved;
    }
  });
});
