# MediCare Voice Assistant

A voice-enabled receptionist for a healthcare clinic. Patients talk to it in the browser, ask about hours, insurance and policies, and book appointments. Answers come from the clinic's own knowledge base, and a booking is only made for a date and time the patient actually said.

**Live demo:** https://medicare-voice-assistant.vercel.app

## Features

- Typed conversation that stays available when the microphone is denied
- Browser speech as a labeled fallback, and GPT-Live over WebRTC when `VOICE_PROVIDER=live` and an OpenAI key is configured
- Answers limited to approved clinic documents, with an explicit "not enough information" result
- Appointment proposals stored in Postgres. "Yes" confirms only the latest unexpired proposal
- Clinic timezone `America/Los_Angeles`, overlap prevention, and idempotent confirmation
- A callback task when someone asks for a person. The app does not claim a live transfer
- Explicit chat, embedding, and voice providers. A key alone is not reported as connected
- Per-IP rate limiting on the chat and booking endpoints (in memory, per server instance)
- Logs keep only metadata, never messages, patient names or visit reasons
- Sign-in with patient, receptionist, and admin roles. Patients book visits and see their own appointments. Receptionists see the full schedule. Admins assign roles.

The clinic is fictional. This demo is not for real patients and is not a HIPAA claim.

See `docs/AUDIT.md`, `docs/PROVIDERS.md`, and `docs/DEPLOYMENT.md`. Live GPT-Live audio is blocked until `OPENAI_API_KEY` is set. Your own ChatGPT plan can be used at `http://127.0.0.1` and on the Vercel clinic with `CHATGPT_PLAN_USAGE=local` and `SIWC_ENCRYPTION_KEY`.

## Tech stack

- Next.js 16, React 19, TypeScript, Tailwind CSS
- Azure, Google Gemini, OpenAI, or Llama for chat, selected with `CHAT_PROVIDER`. A second Gemini model runs only when `GOOGLE_FALLBACK_MODEL` is set. Llama needs `LLAMA_API_KEY` and `LLAMA_BASE_URL`.
- Postgres or PGlite for sessions, proposals, and appointments
- Web Speech API as the labeled voice fallback; GPT-Live when voice is configured
- Vitest and Playwright for tests, GitHub Actions for CI

## Structure

- `app/` pages and API routes (`chat`, `appointment`, `health`, `warmup`, `auth`, `bookings`, `users`)
- `lib/` slot generation, clinic schedule, booking store, grounding check, rate limiting, speech helper, retrieval and LLM code
- `knowledge-base/` clinic content the assistant answers from
- `__tests__/`, `e2e/` unit and end-to-end tests
- `.github/workflows/` CI

## Sign in

There is one sign-in for everyone. A person creates an account with their name, email and a password, then confirms the email with a 6-digit code before they can sign in.

Roles come from the email address:

- Anyone not on a list is a **patient**: the assistant and their own bookings.
- Addresses in `STAFF_EMAILS` are **receptionists**: the front desk schedule.
- Addresses in `ADMIN_EMAILS` are **admins**: role assignments. Set at least one, or nobody can manage roles.

Both lists are comma separated. Set `SESSION_SECRET` in production so the sign-in cookie cannot be forged.

The code is sent with Resend when `RESEND_API_KEY` and `MAIL_FROM` are set. Without them, local development prints the code in the server log, and production refuses to create accounts instead of pretending to send. `AUTH_DEV_CODE` (six digits) fixes the code for tests and is ignored in production.

## Author

Parveen Jaiswal
