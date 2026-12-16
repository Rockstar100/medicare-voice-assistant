import { describe, it, expect } from "vitest";
import { hasPermission } from "../../lib/auth/roles";
import { createSessionToken, readSessionToken } from "../../lib/auth/session";
import { authenticate } from "../../lib/auth/users";

describe("roles and sessions", () => {
  it("gives receptionists the schedule and only admins the people list", () => {
    expect(hasPermission("patient", "viewAllBookings")).toBe(false);
    expect(hasPermission("receptionist", "viewAllBookings")).toBe(true);
    expect(hasPermission("receptionist", "manageUsers")).toBe(false);
    expect(hasPermission("admin", "manageUsers")).toBe(true);
    expect(hasPermission("patient", "chat")).toBe(true);
  });

  it("accepts a signed session and rejects a tampered one", () => {
    const token = createSessionToken({
      userId: "usr_patient",
      email: "patient@medicare.clinic",
      name: "Ava Patel",
      role: "patient",
    });
    expect(readSessionToken(token)?.userId).toBe("usr_patient");
    const [payload, signature] = token.split(".");
    expect(readSessionToken(`${payload}.${signature.slice(0, -1)}x`)).toBeNull();
    expect(authenticate("desk@medicare.clinic", "desk123")?.role).toBe("receptionist");
    expect(authenticate("desk@medicare.clinic", "wrong")).toBeNull();
  });

  it("requires SESSION_SECRET when the app is in production", () => {
    const previousNodeEnv = process.env.NODE_ENV;
    const previousSecret = process.env.SESSION_SECRET;
    const env = process.env as { NODE_ENV?: string; SESSION_SECRET?: string };
    delete env.SESSION_SECRET;
    env.NODE_ENV = "production";
    try {
      expect(() =>
        createSessionToken({
          userId: "usr_patient",
          email: "patient@medicare.clinic",
          name: "Ava Patel",
          role: "patient",
        })
      ).toThrow(/SESSION_SECRET/);
    } finally {
      env.NODE_ENV = previousNodeEnv;
      if (previousSecret === undefined) delete env.SESSION_SECRET;
      else env.SESSION_SECRET = previousSecret;
    }
  });
});
