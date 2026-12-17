import { test, expect } from "@playwright/test";

test.describe("MediCare receptionist", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: /Talk to Mira and book a visit/ }).click();
    await expect(page.getByText("Fictional clinic demo")).toBeVisible();
  });

  test("books from typed text against the local database", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("Fictional clinic demo")).toBeVisible();
    await expect(page.getByText(/She can take questions about hours/)).toBeVisible();
    const input = page.getByLabel("Type your message");
    await input.fill("I need a follow-up with Dr. Chen on Friday at 10:30 am. My name is Alex Rivera.");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByRole("heading", { name: "Offer, not booked yet" })).toBeVisible();

    await input.fill("yes");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByRole("heading", { name: "Booked" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Your visits" })).toBeVisible();
    await expect(page.getByText(/10:30 AM with Dr\. Michael Chen/).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Download calendar invitation" })).toBeVisible();
  });

  test("keeps typing available when the microphone is denied", async ({ page, context }) => {
    await context.grantPermissions([]);
    await page.goto("/");
    const input = page.getByLabel("Type your message");
    await expect(input).toBeEnabled();
    await input.fill("What are your hours?");
    await page.getByRole("button", { name: "Send" }).click();
    // The reply writer may say "weekdays" instead of "Monday through Friday".
    await expect(page.getByText(/8:00 AM/).first()).toBeVisible();
    await expect(input).toBeEnabled();
  });

  test("shows that visit on the front desk", async ({ page }) => {
    const input = page.getByLabel("Type your message");
    await input.fill("I need a follow-up with Dr. Chen on Friday at 2:30 pm. My name is Alex Rivera.");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByRole("heading", { name: "Offer, not booked yet" })).toBeVisible();
    await input.fill("yes");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByRole("heading", { name: "Booked" })).toBeVisible();

    await page.goto("/login");
    await page.getByRole("button", { name: /See every booking at the front desk/ }).click();
    await page.getByRole("link", { name: "Front desk" }).click();
    await expect(page.getByRole("heading", { name: "Front desk" })).toBeVisible();
    await expect(page.getByText(/2:30 PM with Dr\. Michael Chen/)).toBeVisible();
    await expect(page.getByText("Alex Rivera").first()).toBeVisible();
  });
});

test.describe("mocked speech is not a live voice test", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: /Talk to Mira and book a visit/ }).click();
    await expect(page.getByText("Fictional clinic demo")).toBeVisible();
  });

  test("labels the browser path when natural voice is not configured", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText(/Browser speech fallback|fallback/)).toBeVisible();
  });
});
