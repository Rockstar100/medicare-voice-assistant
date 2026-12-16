import crypto from "crypto";

interface AdminPayload {
  exp: number;
  csrf: string;
}

function secret(): string | null {
  return process.env.ADMIN_SESSION_SECRET || null;
}

function sign(payload: AdminPayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = crypto.createHmac("sha256", secret() ?? "").update(body).digest("base64url");
  return `${body}.${mac}`;
}

function passwordsMatch(input: string, expected: string): boolean {
  const left = crypto.createHash("sha256").update(input).digest();
  const right = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(left, right);
}

export function loginAdmin(password: string): { token: string; csrf: string } | null {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected || !secret()) return null;
  if (!passwordsMatch(password, expected)) return null;
  const csrf = crypto.randomBytes(18).toString("base64url");
  const token = sign({ exp: Date.now() + 8 * 60 * 60 * 1000, csrf });
  return { token, csrf };
}

export function readAdmin(token: string | null | undefined, csrfHeader: string | null, method: string): boolean {
  if (!token || !secret()) return false;
  const [body, mac] = token.split(".");
  if (!body || !mac) return false;
  const expected = crypto.createHmac("sha256", secret() ?? "").update(body).digest("base64url");
  const left = Buffer.from(mac);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) return false;
  const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as AdminPayload;
  if (payload.exp < Date.now()) return false;
  if (method !== "GET" && payload.csrf !== csrfHeader) return false;
  return true;
}

export function adminCookie(token: string): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `mc_admin=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secure}`;
}
