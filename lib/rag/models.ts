/** Model names used by the app. Each can be overridden with an environment variable. */

export function getGoogleModel(): string {
  return process.env.GOOGLE_MODEL || "gemini-3.5-flash-lite";
}

export function getGoogleFallbackModel(): string {
  return process.env.GOOGLE_FALLBACK_MODEL || "gemini-3.5-flash";
}

export function getGoogleEmbeddingModel(): string {
  return process.env.GOOGLE_EMBEDDING_MODEL || "gemini-embedding-001";
}

export function getOpenAIModel(): string {
  return process.env.OPENAI_MODEL || "gpt-6-luna";
}

export function getOpenAIEmbeddingModel(): string {
  return process.env.OPENAI_EMBEDDING_MODEL || "text-embedding-3-small";
}
