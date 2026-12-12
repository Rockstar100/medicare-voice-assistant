# MediCare Voice Assistant

A voice-enabled receptionist for a healthcare clinic. Patients talk to it in the browser, ask about hours, insurance and policies, and book appointments. Answers come from the clinic's own knowledge base, and a booking is only made for a date and time the patient actually said.

**Live demo:** https://medicare-voice-assistant.vercel.app

## Features

- Voice conversation using the browser's speech recognition and speech synthesis
- Answers grounded in a clinic knowledge base (retrieval-augmented generation)
- Appointment booking by natural language, with slot checks and nearby alternatives when a slot is taken
- Guard that refuses a booking whose date or time the patient did not say
- Handoff to a human receptionist when needed
- Barge-in: interrupt the assistant at any time

## Tech stack

- Next.js 16, React 19, TypeScript, Tailwind CSS
- Google Gemini (chat and embeddings) with LangChain
- Web Speech API for voice input and output
- Vitest and Playwright for tests

## Structure

- `app/` pages and API routes (`chat`, `appointment`, `health`)
- `lib/` booking slots, booking store, grounding check, retrieval and LLM code
- `knowledge-base/` clinic content the assistant answers from
- `__tests__/`, `e2e/` unit and end-to-end tests

## Author

Parveen Jaiswal
