import { describe, it, expect, beforeEach } from "vitest";
import { checkRateLimit, getClientIp, resetRateLimits } from "../../lib/rate-limit";

function requestFrom(ip: string) {
  return new Request("http://localhost/api/test", { headers: { "x-forwarded-for": ip } });
}

describe("checkRateLimit", () => {
  const options = { name: "test", limit: 3, windowMs: 60_000 };

  beforeEach(() => resetRateLimits());

  it("allows requests up to the limit then blocks", () => {
    const now = 1_000_000;
    const req = requestFrom("203.0.113.1");
    expect(checkRateLimit(req, options, now).allowed).toBe(true);
    expect(checkRateLimit(req, options, now).allowed).toBe(true);
    expect(checkRateLimit(req, options, now).allowed).toBe(true);
    const blocked = checkRateLimit(req, options, now + 1000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(59);
  });

  it("starts a new window after it expires", () => {
    const now = 1_000_000;
    const req = requestFrom("203.0.113.2");
    for (let i = 0; i < 4; i++) checkRateLimit(req, options, now);
    expect(checkRateLimit(req, options, now + 60_001).allowed).toBe(true);
  });

  it("tracks each IP and each route separately", () => {
    const now = 1_000_000;
    for (let i = 0; i < 4; i++) checkRateLimit(requestFrom("203.0.113.3"), options, now);
    expect(checkRateLimit(requestFrom("203.0.113.4"), options, now).allowed).toBe(true);
    expect(checkRateLimit(requestFrom("203.0.113.3"), { ...options, name: "other" }, now).allowed).toBe(true);
  });

  it("uses the first address in x-forwarded-for", () => {
    expect(getClientIp(requestFrom("203.0.113.9, 10.0.0.1"))).toBe("203.0.113.9");
    expect(getClientIp(new Request("http://localhost/"))).toBe("unknown");
  });
});
