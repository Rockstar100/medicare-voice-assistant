# Source audit

Checked against the repository before this upgrade. The interview-guide PDF was not in the workspace. Items the code had already fixed are marked not reproduced.

## Confirmed, blocks safe booking

- "Yes" could not confirm an offered slot. `lib/booking-grounding.ts` ignored assistant text, and `app/api/chat/route.ts` booked from tool arguments plus every date and time the patient had said. A test expected "Yes" to fail.
- Dates and times were paired independently across turns. "Morning" became 09:00.
- `POST /api/appointment` booked with no proposal or confirmation.
- `lib/booking-store.ts` could fall back to process memory and still return success. Slot keys were exact start times, so overlapping durations could both be stored.
- The client `conversationHistory` was trusted for grounding and for the model.
- Only `toolCalls[0]` ran.
- Transfer set a banner and said the caller was transferred. It did not create a staff task.
- The chat route displayed `new Date(date + "T" + time)` without the clinic timezone. Schedule math itself was already in the clinic zone.

## Confirmed, blocks reliable voice

- A finished utterance was dropped while `isProcessingRef` was true. Typed send was disabled for the same reason.
- Barge-in was a button. The page said people could interrupt, but new speech did not stop playback, and the microphone button was disabled during a request.
- Retrieval had no confidence cutoff, no follow-up rewrite, and an in-memory index. Unknown facts could still be answered from model memory.

## Confirmed, blocks production use

- Any non-empty `OPENAI_API_KEY` selected OpenAI for chat and embeddings. Health reported `hasApiKey: true` without a live check.
- `.env.example` set `GOOGLE_API_KEY=AIza...`. The OpenAI example line was commented, so a placeholder OpenAI key did not override Gemini.
- There was no cross-provider fallback. Gemini could retry another Gemini model, which stays on the same provider.
- Rate limits were per process. There was no admin session, CSRF check, or patient session binding. Logs already avoided message text.
- `booking-validation.test.ts` and part of `grounding-validation.test.ts` asserted inline regular expressions. End-to-end tests mocked `/api/chat`.

## Not reproduced

- Speech recognition was created once, in an effect with empty dependencies. Ordinary React updates did not recreate it. Strict Mode's development remount still stopped it.
- Typed input existed. It was disabled while a request was running.
- Slots were a rolling 14-day window, not a hard-coded December 2026 list. Doctor choice was a hash of the day.
- `gpt-6-luna` is a sample model name in the current GPT-Live docs. A key does not verify it.

## What changed

Booking now uses a server draft and a proposal with an id, revision, and expiry. "Yes" confirms only the latest unexpired ready proposal. Postgres, or PGlite when `DATABASE_URL` starts with `pglite:`, is required before a booking is called confirmed. The overlap trigger rejects a second range for the same doctor. The browser keeps the latest completed utterance, stops stale audio, and leaves the text box usable. Provider choice is explicit. Health never says a key is connected.
