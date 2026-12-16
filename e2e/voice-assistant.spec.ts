import { test, expect } from "@playwright/test";

test.describe("MediCare Voice Assistant E2E", () => {
  test.beforeEach(async ({ page, context }) => {
    // Mock API health endpoint
    await context.route("**/api/health", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          status: "ok",
          provider: "google", // Match default provider
          hasApiKey: true,
        }),
      });
    });

    // Mock chat API with deterministic responses
    await context.route("**/api/chat", async (route) => {
      const request = route.request();
      const postData = request.postDataJSON();
      const message = postData?.message || "";

      let response = "";
      let sources: string[] = [];
      let actionTaken = null;

      if (message.toLowerCase().includes("hours")) {
        response =
          "Our clinic is open Monday through Friday, 8 AM to 6 PM, and Saturday 9 AM to 2 PM.";
        sources = ["hours-and-appointments"];
      } else if (
        message.toLowerCase().includes("book") &&
        message.toLowerCase().includes("sarah") &&
        message.toLowerCase().includes("monday")
      ) {
        // Complete booking with all fields
        response =
          "Perfect! I've booked your appointment for Sarah Johnson on Monday, December 15, 2026 at 2:00 PM for annual physical. Your confirmation number is APT-123456-TEST. Is there anything else I can help you with?";
        sources = ["hours-and-appointments"];
        actionTaken = {
          type: "appointment",
          data: {
            patientName: "Sarah Johnson",
            date: "2026-12-15",
            time: "14:00",
            reason: "annual physical",
            bookingId: "APT-123456-TEST",
          },
        };
      } else if (message.toLowerCase().includes("book")) {
        // Partial booking - ask for more info
        response = "I need a bit more information to book your appointment. Could you please provide your name, preferred date, preferred time, and reason for visit?";
        sources = ["hours-and-appointments"];
      } else if (
        message.toLowerCase().includes("transfer") ||
        message.toLowerCase().includes("human")
      ) {
        response =
          "Let me transfer you to one of our staff members who can better assist you. Please hold for a moment.";
        sources = ["about"];
        actionTaken = {
          type: "transfer",
          data: {
            reason: "Patient requested human assistance",
          },
        };
      } else {
        response = "I'd be happy to help you with that question.";
        sources = ["about"];
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          response,
          sources,
          actionTaken,
        }),
      });
    });

    // Mock Web Speech API
    await page.addInitScript(() => {
      class MockSpeechRecognition extends EventTarget {
        continuous = false;
        interimResults = false;
        lang = "en-US";
        onresult: ((event: unknown) => void) | null = null;
        onerror: ((event: unknown) => void) | null = null;
        onend: (() => void) | null = null;
        _hasEmitted = false;

        start() {
          // Only emit once per start() call to prevent duplicates
          if (this._hasEmitted) {
            return;
          }
          this._hasEmitted = true;

          setTimeout(() => {
            const transcript =
              (window as typeof window & { _testTranscript?: string })._testTranscript || "test";
            // Match real SpeechRecognition API: isFinal is on results[i], not results[i][0]
            const event = {
              results: [
                {
                  isFinal: true,
                  0: {
                    transcript,
                    confidence: 0.9,
                  },
                  length: 1,
                },
              ],
              resultIndex: 0,
            };
            if (this.onresult) {
              this.onresult(event);
            }
          }, 100);
        }

        stop() {
          this._hasEmitted = false; // Reset for next start
          if (this.onend) {
            this.onend();
          }
        }
      }

      (window as typeof window & {
        SpeechRecognition?: typeof MockSpeechRecognition;
        webkitSpeechRecognition?: typeof MockSpeechRecognition;
      }).SpeechRecognition = MockSpeechRecognition;
      (window as typeof window & {
        webkitSpeechRecognition?: typeof MockSpeechRecognition;
      }).webkitSpeechRecognition = MockSpeechRecognition;

      class MockSpeechSynthesisUtterance {
        text = "";
        rate = 1.0;
        pitch = 1.0;
        volume = 1.0;
        lang = "";
        voice = null;
        onstart: (() => void) | null = null;
        onend: (() => void) | null = null;
        onerror: ((event: unknown) => void) | null = null;
        onpause: (() => void) | null = null;
        onresume: (() => void) | null = null;
        onmark: ((event: unknown) => void) | null = null;
        onboundary: ((event: unknown) => void) | null = null;

        constructor(text?: string) {
          this.text = text || "";
        }
      }

      const mockSynthesis = {
        speaking: false,
        pending: false,
        paused: false,
        _currentUtterance: null as MockSpeechSynthesisUtterance | null,
        _wasCancelled: false,
        cancelCount: 0,
        spokenCount: 0,

        speak(utterance: MockSpeechSynthesisUtterance) {
          this.speaking = true;
          this.spokenCount++;
          this._currentUtterance = utterance;
          this._wasCancelled = false;
          if (utterance.onstart) {
            setTimeout(() => utterance.onstart?.(), 10);
          }
          setTimeout(() => {
            if (!this._wasCancelled) {
              this.speaking = false;
              this._currentUtterance = null;
              if (utterance.onend) {
                utterance.onend();
              }
            }
          }, 500);
        },

        cancel() {
          this.cancelCount++;
          this._wasCancelled = true;
          this.speaking = false;
          this._currentUtterance = null;
        },

        pause() {
          this.paused = true;
        },

        resume() {
          this.paused = false;
        },

        getVoices() {
          return [];
        },
      };

      Object.defineProperty(window, "speechSynthesis", {
        value: mockSynthesis,
        writable: false,
      });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).SpeechSynthesisUtterance = MockSpeechSynthesisUtterance;
    });

    await page.goto("/login");
    await page.getByRole("button", { name: /Talk to Mira and book a visit/ }).click();
    await expect(page.getByRole("heading", { name: "MediCare Voice Assistant" })).toBeVisible();
  });

  test("should load page and show connected status", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    await expect(page.locator("h1")).toContainText("MediCare Voice Assistant");
    await expect(page.getByText("Model configured: Google Gemini")).toBeVisible();
    await expect(page.getByText(/has not tested that connection/i)).toBeVisible();

    const micButton = page.getByRole("button", { name: /listening/i });
    await expect(micButton).toBeVisible();
    await expect(micButton).not.toBeDisabled();
  });

  test("should handle voice conversation with clinic hours question", async ({
    page,
  }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    // Set transcript and click mic
    await page.evaluate(() => {
      (window as typeof window & { _testTranscript?: string })._testTranscript =
        "What are your clinic hours?";
    });

    const micButton = page.getByRole("button", { name: /listening/i });
    await micButton.click();
    
    // Target the latest assistant message specifically (not all occurrences)
    await expect(
      page.locator('.bg-white.border.border-gray-200', { hasText: /Monday through Friday/i }).last()
    ).toBeVisible({ timeout: 5000 });
  });

  test("should handle appointment booking request with confirmation card", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    // Complete booking flow
    await page.evaluate(() => {
      (window as typeof window & { _testTranscript?: string })._testTranscript =
        "Book appointment for Sarah Johnson on Monday at 2pm for annual physical";
    });

    const micButton = page.getByRole("button", { name: /listening/i });
    await micButton.click();

    // Use Playwright's auto-waiting for confirmation card
    await expect(page.getByText(/Appointment Confirmed/i)).toBeVisible({ timeout: 5000 });
    
    // Check booking ID is displayed in the confirmation card (use more specific locator)
    await expect(page.locator('span.font-mono', { hasText: /APT-123456-TEST/i })).toBeVisible();

    // Check patient name is displayed in confirmation card
    await expect(page.locator('div.bg-green-50', { hasText: /Sarah Johnson/i })).toBeVisible();

    // Check confirmation number text in card (use specific element)
    await expect(page.locator('strong', { hasText: /Confirmation Number/i })).toBeVisible();

    // The card belongs to the assistant's booking message inside the chat panel,
    // and the page layout above the chat panel does not move.
    const chatPanel = page.locator("div.h-96.overflow-y-auto");
    await expect(chatPanel.getByTestId("appointment-card")).toBeVisible();
  });

  test("should not shift the chat panel when a booking is confirmed", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    // Position within the document, so page scrolling does not affect the check.
    const panelTop = () =>
      page
        .locator("div.h-96.overflow-y-auto")
        .evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    const before = await panelTop();

    await page.evaluate(() => {
      (window as typeof window & { _testTranscript?: string })._testTranscript =
        "Book appointment for Sarah Johnson on Monday at 2pm for annual physical";
    });
    await page.getByRole("button", { name: /listening/i }).click();
    await expect(page.getByText(/Appointment Confirmed/i)).toBeVisible({ timeout: 5000 });

    expect(await panelTop()).toBeCloseTo(before, 0);
    // Nothing is inserted above the chat panel.
    const cardIsInsidePanel = await page
      .getByTestId("appointment-card")
      .evaluate((el) => Boolean(el.closest("div.h-96")));
    expect(cardIsInsidePanel).toBe(true);
  });

  test("should handle human handoff request with transfer state", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    await page.evaluate(() => {
      (window as typeof window & { _testTranscript?: string })._testTranscript =
        "I need to speak to a human";
    });

    const micButton = page.getByRole("button", { name: /listening/i });
    await micButton.click();

    await expect(page.getByRole("heading", { name: "Staff help requested" })).toBeVisible({
      timeout: 5000,
    });
    await expect(page.getByText(/cannot place a live phone transfer/i)).toBeVisible();
  });

  test("should let the user interrupt a spoken reply", async ({
    page,
  }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    await page.evaluate(() => {
      (window as typeof window & { _testTranscript?: string })._testTranscript =
        "What are your hours?";
    });

    const micButton = page.getByRole("button", { name: /listening/i });
    await micButton.click();

    // Interrupt the reply while it is being spoken
    const stopButton = page.getByRole("button", { name: "Stop speaking" });
    await expect(stopButton).toBeVisible({ timeout: 5000 });
    await stopButton.click();

    const wasCancelled = await page.evaluate(() => {
      return (
        window.speechSynthesis as typeof window.speechSynthesis & {
          _wasCancelled?: boolean;
        }
      )._wasCancelled;
    });

    expect(wasCancelled).toBe(true);
  });

  test("should capture screenshot of working UI", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    await page.evaluate(() => {
      (window as typeof window & { _testTranscript?: string })._testTranscript =
        "What are your clinic hours?";
    });

    const micButton = page.getByRole("button", { name: /listening/i });
    await micButton.click();
    await page.waitForTimeout(2500);

    await page.screenshot({
      path: "test-results/e2e-screenshot.png",
      fullPage: true,
    });

    // Verify screenshot was created
    const { existsSync } = await import("fs");
    const exists = existsSync("test-results/e2e-screenshot.png");
    expect(exists).toBe(true);
  });

  test("should answer a typed question", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    const input = page.getByLabel("Type your question");
    await expect(input).toBeVisible();
    await input.fill("What are your clinic hours?");
    await input.press("Enter");

    await expect(page.getByText(/Monday through Friday/i).last()).toBeVisible({ timeout: 5000 });
    await expect(input).toHaveValue("");
  });

  test("should speak the reply without cancelling it", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    await page.getByLabel("Type your question").fill("What are your clinic hours?");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText(/Monday through Friday/i).last()).toBeVisible({ timeout: 5000 });
    await page.waitForTimeout(800);

    const synth = await page.evaluate(() => {
      const s = window.speechSynthesis as unknown as { cancelCount: number; spokenCount: number };
      return { cancelCount: s.cancelCount, spokenCount: s.spokenCount };
    });
    expect(synth.spokenCount).toBeGreaterThan(0);
    expect(synth.cancelCount).toBe(0);
  });

  test("should replay a reply and turn voice replies off", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    const input = page.getByLabel("Type your question");
    await input.fill("What are your clinic hours?");
    await input.press("Enter");
    await expect(page.getByText(/Monday through Friday/i).last()).toBeVisible({ timeout: 5000 });
    await page.waitForTimeout(800);

    const spoken = () =>
      page.evaluate(
        () => (window.speechSynthesis as unknown as { spokenCount: number }).spokenCount
      );
    const afterReply = await spoken();

    await page.getByRole("button", { name: "Replay this reply" }).click();
    await expect.poll(spoken).toBeGreaterThan(afterReply);

    await page.getByRole("button", { name: "Turn spoken replies off" }).click();
    await page.waitForTimeout(700);
    const afterOff = await spoken();
    await input.fill("What are your clinic hours?");
    await input.press("Enter");
    await page.waitForTimeout(1000);
    expect(await spoken()).toBe(afterOff);

    // An explicit Replay click still speaks while voice replies are off,
    // and the button says so.
    const replay = page.getByRole("button", { name: "Replay this reply" }).first();
    await expect(replay).toHaveAttribute("title", /even though voice replies are off/);
    await replay.click();
    await expect.poll(spoken).toBeGreaterThan(afterOff);
  });

  test("keeps a message typed while an answer is still in progress", async ({ page }) => {
    let releaseFirst: () => void = () => {};
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let calls = 0;
    await page.route("**/api/chat", async (route) => {
      calls += 1;
      const message = route.request().postDataJSON()?.message || "";
      if (calls === 1) await firstGate;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          response: `Noted: ${message}`,
          sources: ["about"],
          actionTaken: null,
        }),
      });
    });

    await page.goto("/");
    await page.waitForLoadState("networkidle");
    const input = page.getByLabel("Type your question");
    await input.fill("First question");
    await input.press("Enter");
    await expect(page.getByText("Checking that for you.")).toBeVisible();
    await input.fill("Second question");
    await input.press("Enter");
    await expect(page.getByText("waiting to send")).toBeVisible();
    releaseFirst();
    await expect(page.getByText("Noted: Second question")).toBeVisible({ timeout: 5000 });
    await expect(page.getByText("Noted: First question")).toBeVisible();
  });

  test("ends the conversation without disabling typed input", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    const input = page.getByLabel("Type your question");
    await input.fill("What are your clinic hours?");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText(/Monday through Friday/i).last()).toBeVisible({ timeout: 5000 });

    await page.getByRole("button", { name: "End conversation" }).click();
    await expect(page.getByText(/Monday through Friday/i)).toHaveCount(0);
    await expect(input).toBeEnabled();

    await input.fill("What are your clinic hours?");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText(/Monday through Friday/i).last()).toBeVisible({ timeout: 5000 });
  });

  test("shows an offer as not booked until the patient agrees", async ({ page }) => {
    await page.route("**/api/chat", async (route) => {
      const message = String(route.request().postDataJSON()?.message || "");
      const agreed = message.toLowerCase() === "yes";
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          response: agreed
            ? "You're booked. Your confirmation is on screen."
            : "There's an opening with Dr. Sarah Johnson on Tuesday, December 15 at 9:00 AM, for John Doe. Shall I book it?",
          sources: [],
          actionTaken: agreed
            ? {
                type: "appointment",
                data: {
                  patientName: "John Doe",
                  date: "2026-12-15",
                  time: "09:00",
                  reason: "checkup",
                  doctor: "Dr. Sarah Johnson",
                  bookingId: "APT-OFFER-TEST",
                },
              }
            : {
                type: "proposal",
                data: {
                  patientName: "John Doe",
                  date: "2026-12-15",
                  time: "09:00",
                  reason: "checkup",
                  doctor: "Dr. Sarah Johnson",
                },
              },
        }),
      });
    });

    await page.goto("/");
    await page.waitForLoadState("networkidle");
    const input = page.getByLabel("Type your question");
    await input.fill("Book appointment for John Doe on December 15 at 9am for checkup");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("proposal-card")).toBeVisible({ timeout: 5000 });
    await expect(page.getByRole("heading", { name: "Not booked yet" })).toBeVisible();
    await expect(page.getByText("Appointment confirmed")).toHaveCount(0);

    await input.fill("yes");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("appointment-card")).toBeVisible({ timeout: 5000 });
    await expect(page.getByText("Appointment confirmed")).toBeVisible();
    await expect(page.getByText("APT-OFFER-TEST")).toBeVisible();
  });

  test("sends edited booking details as a follow-up the patient can see", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => {
      (window as typeof window & { _testTranscript?: string })._testTranscript =
        "Book appointment for Sarah Johnson on Monday at 2pm for annual physical";
    });
    await page.getByRole("button", { name: /listening/i }).click();
    await expect(page.getByText(/Appointment confirmed/i)).toBeVisible({ timeout: 5000 });

    await page.getByRole("button", { name: "Change these details" }).click();
    await page.getByLabel("Patient name").fill("Sam Lee");
    await page.getByRole("button", { name: "Send this change" }).click();
    await expect(page.getByText(/Patient name: Sam Lee/i)).toBeVisible();
  });
});
