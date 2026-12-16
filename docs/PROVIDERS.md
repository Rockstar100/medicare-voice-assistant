# Provider matrix

A configured key is `configured_unverified`. Health does not call it connected. An admin probe is the only path that can return `verified`.

| Capability | How it is selected | Notes |
| --- | --- | --- |
| Chat | `CHAT_PROVIDER=azure`, `openai`, or `google` | One valid credential may be used. Azure needs `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY`, and `AZURE_OPENAI_MODELS`. More than one credential without `CHAT_PROVIDER` stays not configured. Receptionist replies are spoken by that model from the server's draft. The draft is kept if the model drops a name, time, price, or question. Emergency wording stays fixed. |
| Embeddings | `EMBEDDING_PROVIDER` | Indexes are keyed by model and dimension. A different model is not mixed in. |
| Voice | `VOICE_PROVIDER=live` or `browser` | Unset stays on the labeled browser fallback even if an OpenAI key exists. |
| GPT-Live | Server `OPENAI_API_KEY` at `POST /v1/live/sessions` | The browser receives only the SDP answer. Realtime events are not sent. |
| ChatGPT identity | Loopback only: `CHATGPT_PLAN_USAGE=local`, `SIWC_ENCRYPTION_KEY`, and `http://127.0.0.1` | The hosted login page does not offer ChatGPT sign-in. A local callback can still sign the person in as a patient. |
| ChatGPT plan text | Same local checks, plus the granted scope `chatgpt.tokens.use.direct` | Off on this hosted app. The clinic API key is never a fallback, and plan tokens are not used for voice. |
| Plan voice, transcription, speech, embeddings | Not available | Plan tokens are not used for those APIs. |
| Booking storage | `DATABASE_URL` | Empty means "not configured". Memory is not a successful booking. |
| Email, SMS, WhatsApp | `NOTIFY_*_URL` | `accepted` only after that URL accepts the send. Otherwise `not_configured`. |
| Phone, SIP, external calendar, EHR | Not configured | Adapters are not wired. |

Statuses: `not_configured`, `configured_unverified`, `verified`, `invalid_credential`, `model_unavailable`, `permission_or_billing`, `temporary_failure`.

`ALLOW_PROVIDER_FALLBACK` must be `true` before patient data is sent to a second vendor. The default is off. Gemini retries another Gemini model only when `GOOGLE_FALLBACK_MODEL` is set.

Placeholder values that contain `...`, or the exact words `changeme`, `placeholder`, `your-key`, `insert-key`, `todo`, `xxx`, `sk-`, or `aiza`, are `invalid_credential`.

Hosted ChatGPT plan usage is not available. OpenAI's open-source plan flow is for a local client on `http://127.0.0.1`. A public deployment needs a separate commercial approval and an issued client before a hosted button can exist. Publishing this repository does not make the Vercel demo eligible. The hosted login page does not mention ChatGPT sign-in. To change a visit after it is booked, use Change on Your visits, or tell Mira "change my appointment" and the new day. Cancel asks for yes before the visit is removed.
