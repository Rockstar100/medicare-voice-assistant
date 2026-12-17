import fs from "fs";
import { describe, expect, it } from "vitest";
import { speakClinicFact, spokenOpening } from "../../lib/voice/say";

function paragraph(file: string, marker: string): string {
  const text = fs.readFileSync(`knowledge-base/${file}`, "utf8").replace(/\r\n?/g, "\n");
  const found = text.split(/\n\n+/).find((block) => block.includes(marker));
  if (!found) throw new Error(`missing ${marker}`);
  return found;
}

describe("spoken clinic facts", () => {
  it("says the hours the way a person at the desk would", () => {
    expect(speakClinicFact(paragraph("hours-and-appointments.txt", "CLINIC HOURS"), "What are your hours?")).toBe(
      "We're open Monday through Friday, 8:00 AM to 6:00 PM. Saturday, 9:00 AM to 2:00 PM. Sunday, we're closed."
    );
  });

  it("answers a sick-visit price from the price list", () => {
    expect(speakClinicFact(paragraph("insurance-and-pricing.txt", "SELF-PAY"), "How much does a sick visit cost?")).toBe(
      "A sick visit is $120 without insurance."
    );
  });

  it("names the plans that are actually written down", () => {
    const spoken = speakClinicFact(paragraph("insurance-and-pricing.txt", "ACCEPTED INSURANCE"), "Which insurance do you take?");
    expect(spoken).toMatch(/^We take Blue Cross Blue Shield/);
    expect(spoken).toMatch(/Kaiser Permanente \(referrals only\)\.$/);
    expect(spoken).not.toMatch(/555/);
  });

  it("says a visit the way the desk would read it", () => {
    expect(spokenOpening("2026-12-18", "10:30:00", "Dr. Michael Chen")).toBe(
      "Friday, December 18 at 10:30 AM with Dr. Michael Chen"
    );
  });

  it("says the address without the heading", () => {
    expect(speakClinicFact(paragraph("about.txt", "Location:"), "What is the clinic address?")).toBe(
      "We're at 456 Market Street, Suite 200, San Francisco, CA 94103."
    );
  });
});
