import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "crypto";
import type { Db } from "../db/client";
import { fixedDevCode, sendVerificationEmail, type VerificationMailer } from "./mailer";
import { hashPassword, verifyPassword } from "./password";
import { isRole, type Role } from "./roles";

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

const CODE_MINUTES = 15;
const MAX_ATTEMPTS = 5;

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function validEmail(value: string): boolean {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

function emailList(value: string | undefined): string[] {
  return (value ?? "")
    .split(/[,\s;]+/)
    .map(normalizeEmail)
    .filter(Boolean);
}

/** Everyone starts as a patient. Staff and admin come from the clinic's own lists. */
export function roleForEmail(email: string, env: Record<string, string | undefined> = process.env): Role {
  const address = normalizeEmail(email);
  if (emailList(env.ADMIN_EMAILS).includes(address)) return "admin";
  if (emailList(env.STAFF_EMAILS).includes(address)) return "receptionist";
  return "patient";
}

function secret(): string {
  return process.env.SESSION_SECRET || "medicare-local-session-secret";
}

function codeHash(email: string, code: string): string {
  return createHash("sha256").update(`${email}:${code}:${secret()}`).digest("hex");
}

function toPublic(row: { id: string; email: string; name: string; role: string }): PublicUser {
  // An address on the clinic's admin or staff list always gets that role, even if it signed up before it was listed.
  const listed = roleForEmail(row.email);
  const stored: Role = isRole(row.role) ? row.role : "patient";
  return { id: row.id, email: row.email, name: row.name, role: listed !== "patient" ? listed : stored };
}

async function issueCode(db: Db, email: string, mailer: VerificationMailer): Promise<void> {
  const code = fixedDevCode() ?? String(randomInt(0, 1_000_000)).padStart(6, "0");
  const expires = new Date(Date.now() + CODE_MINUTES * 60_000).toISOString();
  await db.query(
    `INSERT INTO email_codes (email, code_hash, expires_at, attempts, created_at)
     VALUES ($1, $2, $3, 0, $4)
     ON CONFLICT (email) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at,
       attempts = 0, created_at = EXCLUDED.created_at`,
    [email, codeHash(email, code), expires, new Date().toISOString()]
  );
  await mailer(email, code);
}

export type AccountResult<T = unknown> = ({ ok: true } & T) | { ok: false; error: string };

export async function registerAccount(
  db: Db,
  input: { email: string; name: string; password: string },
  mailer: VerificationMailer = sendVerificationEmail
): Promise<AccountResult> {
  const email = normalizeEmail(input.email);
  const name = input.name.trim().replace(/\s+/g, " ");
  if (!validEmail(email)) return { ok: false, error: "Enter a valid email address" };
  if (name.length < 1 || name.length > 80) return { ok: false, error: "Enter your name" };
  if (input.password.length < 8 || input.password.length > 200) {
    return { ok: false, error: "Use a password of at least 8 characters" };
  }
  const existing = await db.query<{ email_verified_at: string | null }>(
    `SELECT email_verified_at FROM app_users WHERE email = $1`,
    [email]
  );
  if (existing[0]?.email_verified_at) {
    return { ok: false, error: "That email already has an account. Sign in instead." };
  }
  const salt = randomBytes(16).toString("hex");
  const hash = hashPassword(input.password, salt);
  await db.query(
    `INSERT INTO app_users (id, email, name, role, salt, password_hash, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, salt = EXCLUDED.salt, password_hash = EXCLUDED.password_hash`,
    [`usr_${randomUUID()}`, email, name, roleForEmail(email), salt, hash, new Date().toISOString()]
  );
  try {
    await issueCode(db, email, mailer);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not send the code" };
  }
  return { ok: true };
}

export async function verifyEmailCode(db: Db, emailInput: string, code: string): Promise<AccountResult<{ user: PublicUser }>> {
  const email = normalizeEmail(emailInput);
  const rows = await db.query<{ code_hash: string; expires_at: string; attempts: number }>(
    `SELECT code_hash, expires_at, attempts FROM email_codes WHERE email = $1`,
    [email]
  );
  const row = rows[0];
  const wrong = { ok: false as const, error: "That code is not right. Check the email and try again." };
  if (!row) return { ok: false, error: "Ask for a new code first" };
  if (Number(row.attempts) >= MAX_ATTEMPTS) return { ok: false, error: "Too many tries. Ask for a new code." };
  if (new Date(row.expires_at).getTime() < Date.now()) return { ok: false, error: "That code has expired. Ask for a new one." };

  const expected = Buffer.from(row.code_hash);
  const actual = Buffer.from(codeHash(email, code.trim()));
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    await db.query(`UPDATE email_codes SET attempts = attempts + 1 WHERE email = $1`, [email]);
    return wrong;
  }
  await db.query(`UPDATE app_users SET email_verified_at = $2 WHERE email = $1 AND email_verified_at IS NULL`, [
    email,
    new Date().toISOString(),
  ]);
  await db.query(`DELETE FROM email_codes WHERE email = $1`, [email]);
  const users = await db.query<{ id: string; email: string; name: string; role: string }>(
    `SELECT id, email, name, role FROM app_users WHERE email = $1 AND email_verified_at IS NOT NULL`,
    [email]
  );
  if (!users[0]) return { ok: false, error: "Create an account first" };
  return { ok: true, user: toPublic(users[0]) };
}

export type SignInResult = { ok: true; user: PublicUser } | { ok: false; error: string; needsCode?: boolean };

export async function signIn(
  db: Db,
  emailInput: string,
  password: string,
  mailer: VerificationMailer = sendVerificationEmail
): Promise<SignInResult> {
  const email = normalizeEmail(emailInput);
  const rows = await db.query<{
    id: string;
    email: string;
    name: string;
    role: string;
    salt: string;
    password_hash: string;
    email_verified_at: string | null;
  }>(`SELECT id, email, name, role, salt, password_hash, email_verified_at FROM app_users WHERE email = $1`, [email]);
  const row = rows[0];
  if (!row || !verifyPassword(password, row.salt, row.password_hash)) {
    return { ok: false, error: "Email or password is incorrect" };
  }
  if (!row.email_verified_at) {
    try {
      await issueCode(db, email, mailer);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Could not send the code" };
    }
    return { ok: false, error: "Confirm your email. We sent you a new code.", needsCode: true };
  }
  return { ok: true, user: toPublic(row) };
}

export async function findAccount(db: Db, id: string): Promise<PublicUser | null> {
  const rows = await db.query<{ id: string; email: string; name: string; role: string }>(
    `SELECT id, email, name, role FROM app_users WHERE id = $1 AND email_verified_at IS NOT NULL`,
    [id]
  );
  return rows[0] ? toPublic(rows[0]) : null;
}

export async function listAccounts(db: Db): Promise<PublicUser[]> {
  const rows = await db.query<{ id: string; email: string; name: string; role: string }>(
    `SELECT id, email, name, role FROM app_users WHERE email_verified_at IS NOT NULL ORDER BY created_at, email`
  );
  return rows.map(toPublic);
}

export async function updateAccountRole(db: Db, id: string, role: string): Promise<PublicUser | { error: string }> {
  if (!isRole(role)) return { error: "Unknown role" };
  const user = await findAccount(db, id);
  if (!user) return { error: "User not found" };
  if (user.role === "admin" && role !== "admin") {
    const admins = (await listAccounts(db)).filter((entry) => entry.role === "admin");
    if (admins.length <= 1) return { error: "The clinic needs at least one admin" };
  }
  await db.query(`UPDATE app_users SET role = $2 WHERE id = $1`, [id, role]);
  return { ...user, role };
}
