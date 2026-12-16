/**
 * The in-memory proposal route was replaced by the Postgres booking service.
 * The same failure cases live in __tests__/receptionist.test.ts.
 */
import { describe, expect, it } from "vitest";
import { handlePatientMessage } from "../../lib/booking/service";

describe("proposal confirmation", () => {
  it("is covered by the Postgres receptionist suite", () => {
    expect(typeof handlePatientMessage).toBe("function");
  });
});
