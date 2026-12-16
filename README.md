# MediCare Voice Assistant

A voice-enabled receptionist for a healthcare clinic. Patients talk to it in the browser, ask about hours, insurance and policies, and book appointments. Answers come from the clinic's own knowledge base, and a booking is only made for a date and time the patient actually said.

**Live demo:** https://medicare-voice-assistant.vercel.app

## Features

- Voice conversation using the browser's speech recognition and speech synthesis, plus a text box for typing questions
- Spoken replies with a speaker on/off toggle, a replay button on each reply and a stop button
- Answers grounded in a clinic knowledge base (retrieval-augmented generation)
- Appointment booking by natural language against a rolling 14-day window of slots, built from the clinic's opening hours (Sunday closed) in the clinic's timezone
- Slot checks that reject past dates, times outside the schedule and double bookings, with nearby alternatives offered in chat
- Guard that refuses a booking whose date or time the patient did not say
- Plain-language messages when the microphone is blocked or unavailable
- Handoff to a human receptionist when needed
- Per-IP rate limiting on the chat and booking endpoints (in memory, per server instance)
- Logs keep only metadata, never messages, patient names or visit reasons

## Tech stack

- Next.js 16, React 19, TypeScript, Tailwind CSS
- One named chat provider, Google Gemini or OpenAI, set with `LLM_PROVIDER`. Embeddings use that same provider. A second key does not take over, and a placeholder key is rejected
- LangChain for embeddings and an in-memory vector store over the knowledge base
- Web Speech API for voice input and output
- Vitest and Playwright for tests, GitHub Actions for CI

## Structure

- `app/` pages and API routes (`chat`, `appointment`, `health`, `warmup`)
- `lib/` slot generation, clinic schedule, booking store, grounding check, rate limiting, speech helper, retrieval and LLM code
- `knowledge-base/` clinic content the assistant answers from
- `__tests__/`, `e2e/` unit and end-to-end tests
- `.github/workflows/` CI

## Configuration

Copy `.env.example` to `.env.local` and set `LLM_PROVIDER` to `google` or `openai`, then set only that provider's key. The key stays on the server. `/api/health` reports `configured` or `misconfigured` and `connectionTested: false` until a real call is made. It does not report a connection from the presence of a key. Spoken replies use the browser. A clinic Live voice session is not configured. Sign in with ChatGPT is not available for this hosted clinic app.

## Author

Parveen Jaiswal
