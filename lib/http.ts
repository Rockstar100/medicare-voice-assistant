import { checkRateLimit, tooManyRequests, type RateLimitOptions } from "./rate-limit";

export const SESSION_COOKIE = "mc_session";

export function readCookie(request: Request, name: string): string | null {
  const jar = (request as { cookies?: { get: (cookieName: string) => { value: string } | undefined } }).cookies;
  const fromJar = jar?.get?.(name)?.value;
  if (fromJar) return fromJar;
  const header = request.headers.get("cookie") ?? "";
  const match = header.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

export function sessionCookie(id: string): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${id}; HttpOnly; SameSite=Lax; Path=/; Max-Age=3600${secure}`;
}

export function originAllowed(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function limit(request: Request, options: RateLimitOptions): Response | null {
  const result = checkRateLimit(request, options);
  if (!result.allowed) return tooManyRequests(result.retryAfterSeconds);
  return null;
}
