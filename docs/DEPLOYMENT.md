# Deployment and rollback

This app is a fictional San Francisco clinic demo. It is not for real patients and it is not a HIPAA claim.

## Required before a real conversation

- `DATABASE_URL` for any confirmed booking. Use a Postgres instance you already operate, or `pglite:./data/clinic` for a local file. An empty value keeps Mira on clinic questions and refuses to confirm a visit. A Supabase session pooler URL uses port 5432 and `sslmode=no-verify`, because the direct database host is IPv6-only and node-pg treats `sslmode=require` as full certificate verification.
- `OPENAI_API_KEY` and `VOICE_PROVIDER=live` for GPT-Live. Without them, the page stays on the labeled browser-speech fallback.
- `CHAT_PROVIDER` when more than one chat credential is present. Llama chat uses `LLAMA_API_KEY`, `LLAMA_BASE_URL`, and optional `LLAMA_MODEL`.
- `SESSION_SECRET` so patient, receptionist, and admin sign-in cookies cannot be forged.
- `ADMIN_PASSWORD` and `ADMIN_SESSION_SECRET` for the extra staff-password form. A signed-in admin can open staff tools without that password.
- To test with your own ChatGPT plan, run the app at `http://127.0.0.1` with `CHATGPT_PLAN_USAGE=local` and `SIWC_ENCRYPTION_KEY`. OpenAI finishes that sign-in only on that address. Plan tokens are not used for voice.

Optional: `GOOGLE_API_KEY`, `LLAMA_API_KEY`, `LLAMA_BASE_URL`, `LLAMA_MODEL`, notification URLs, `CRON_SECRET`, `OPENAI_LIVE_USD_PER_MINUTE`.

## Deploy

Set the variables above in the host, then deploy the Next.js app as usual (`npm run build` and the platform start command). The first booking request runs `db/migrations` once and seeds three fictional doctors. Do not point `DATABASE_URL` at a production clinical database.

Call `POST /api/jobs/notifications` with `Authorization: Bearer $CRON_SECRET` from a scheduler. Notification work is not fired inside the booking request.

## Rollback

Deploy the previous release. The migration only adds tables and a trigger; it does not drop existing application tables from the old file store. To remove this schema from a database you control, drop the tables created in `db/migrations/001_init.sql` after exporting anything you need. Bookings made only in the old JSON file are not in Postgres.

## What was exercised here

Locally tested: booking proposals, overlap prevention, idempotency, PGlite reopen, clinic timezone math, the utterance queue, provider status, the disabled plan adapter, notification `not_configured`, and the text UI when Playwright browsers are installed.

Not live-verified: a real GPT-Live session, speech quality, provider billing, email or SMS delivery, and a completed ChatGPT plan sign-in. Those stay blocked until the credentials above exist. Mocked session tests are not a listening test.
