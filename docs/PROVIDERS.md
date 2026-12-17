# Provider matrix

A configured key is `configured_unverified`. Health does not call it connected. An admin probe is the only path that can return `verified`.

| Capability | How it is selected | Notes |
| --- | --- | --- |
| Chat | `CHAT_PROVIDER=azure`, `openai`, `google`, or `llama` | One valid credential may be used. Azure needs `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY`, and `AZURE_OPENAI_MODELS`. Llama needs `LLAMA_API_KEY` and `LLAMA_BASE_URL`. More than one credential without `CHAT_PROVIDER` stays not configured. Receptionist replies are written by that model from clinic facts. There is no scripted reply. |
| Embeddings | `EMBEDDING_PROVIDER` | Indexes are keyed by model and dimension. A different model is not mixed in. |
| Voice | `VOICE_PROVIDER=live` or `browser` | Unset stays on the labeled browser fallback even if an OpenAI key exists. |
| Studio voice | Off by default. `TTS_PROVIDER=google`, `openai`, or `azure` turns it on, and it must match the chat vendor. Azure also needs `AZURE_OPENAI_TTS_DEPLOYMENT`. | `POST /api/voice/speak` returns WAV audio. Text goes only to the vendor that already writes the reply. Any failure falls back to browser speech. |
| GPT-Live | Server `OPENAI_API_KEY` at `POST /v1/live/sessions` | The browser receives only the SDP answer. Realtime events are not sent. |
| ChatGPT identity | `CHATGPT_PLAN_USAGE=local` and `SIWC_ENCRYPTION_KEY` | Continue with ChatGPT is offered at `http://127.0.0.1` and on `*.vercel.app`. The callback signs that person in as a patient and can use their own plan for text. |
| ChatGPT plan text | Same local checks, plus the granted scope `chatgpt.tokens.use.direct` | The clinic API key is never a fallback. Plan tokens are not used for voice. |
| Plan voice, transcription, speech, embeddings | Not available | Plan tokens are not used for those APIs. |
| Booking storage | `DATABASE_URL` | Empty means "not configured". Memory is not a successful booking. |
| Email, SMS, WhatsApp | `NOTIFY_*_URL` | `accepted` only after that URL accepts the send. Otherwise `not_configured`. |
| Phone, SIP, external calendar, EHR | Not configured | Adapters are not wired. |

Statuses: `not_configured`, `configured_unverified`, `verified`, `invalid_credential`, `model_unavailable`, `permission_or_billing`, `temporary_failure`.

`ALLOW_PROVIDER_FALLBACK` must be `true` before patient data is sent to a second vendor. The default is off. Gemini retries another Gemini model only when `GOOGLE_FALLBACK_MODEL` is set.

Placeholder values that contain `...`, or the exact words `changeme`, `placeholder`, `your-key`, `insert-key`, `todo`, `xxx`, `sk-`, or `aiza`, are `invalid_credential`.

Your own ChatGPT plan can be used at `http://127.0.0.1` and on this Vercel clinic when `CHATGPT_PLAN_USAGE=local` and `SIWC_ENCRYPTION_KEY` are set. Voice stays on the clinic setup. To change a visit after it is booked, use Change on Your visits, or tell Mira "change my appointment" and the new day. Cancel asks for yes before the visit is removed.
