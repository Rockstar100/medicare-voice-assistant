export type ChatProvider = "openai" | "google" | "azure" | "llama";
export type VoiceProvider = "live" | "browser";
export type ProviderStatus =
  | "not_configured"
  | "configured_unverified"
  | "verified"
  | "invalid_credential"
  | "model_unavailable"
  | "permission_or_billing"
  | "temporary_failure";

export type EnvLike = Record<string, string | undefined>;

export interface ResolvedProvider {
  ok: true;
  provider: ChatProvider;
  credential: string;
}

export interface ProviderConfigError {
  ok: false;
  status: "not_configured" | "invalid_credential";
  message: string;
}

/** Obvious sample values. A present key is still not a verified connection. */
export function credentialState(value: string | undefined): "missing" | "placeholder" | "present" {
  if (!value || !value.trim()) return "missing";
  const trimmed = value.trim();
  if (trimmed.includes("...")) return "placeholder";
  if (/^(changeme|placeholder|your[-_ ]?key|insert[-_ ]?key|todo|xxx+|sk-|aiza)$/i.test(trimmed)) {
    return "placeholder";
  }
  return "present";
}

function keyFor(provider: ChatProvider, env: EnvLike): string | undefined {
  if (provider === "openai") return env.OPENAI_API_KEY;
  if (provider === "azure") return env.AZURE_OPENAI_API_KEY;
  if (provider === "llama") return env.LLAMA_API_KEY;
  return env.GOOGLE_API_KEY;
}

function credentialName(provider: ChatProvider): string {
  if (provider === "openai") return "OPENAI_API_KEY";
  if (provider === "azure") return "AZURE_OPENAI_API_KEY";
  if (provider === "llama") return "LLAMA_API_KEY";
  return "GOOGLE_API_KEY";
}

/** OpenAI-compatible Llama base URL. Local servers may use http on 127.0.0.1 or localhost. */
export function llamaBaseUrl(env: EnvLike = process.env): string | null {
  const raw = env.LLAMA_BASE_URL?.trim().replace(/\/$/, "");
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    if (url.protocol === "https:" || (url.protocol === "http:" && local)) return raw;
  } catch {
    return null;
  }
  return null;
}

export function llamaModel(env: EnvLike = process.env): string {
  return env.LLAMA_MODEL?.trim() || "llama-3.3-70b";
}

export function azureChatModels(env: EnvLike = process.env): string[] {
  const raw = env.AZURE_OPENAI_MODELS?.trim();
  if (!raw) return [];
  if (raw.startsWith("[")) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed.map((item) => String(item).trim()).filter(Boolean);
    } catch {
      return [];
    }
  }
  return raw.split(",").map((item) => item.trim()).filter(Boolean);
}

function resolveNamed(
  provider: ChatProvider,
  env: EnvLike
): ResolvedProvider | ProviderConfigError {
  const state = credentialState(keyFor(provider, env));
  if (state === "missing") {
    return {
      ok: false,
      status: "not_configured",
      message: `Set ${credentialName(provider)} for the ${provider} provider.`,
    };
  }
  if (state === "placeholder") {
    return {
      ok: false,
      status: "invalid_credential",
      message: `The ${provider} credential is a placeholder. Replace it with a real key or leave it empty.`,
    };
  }
  if (provider === "azure") {
    const endpoint = env.AZURE_OPENAI_ENDPOINT?.trim();
    if (!endpoint || !endpoint.startsWith("https://")) {
      return {
        ok: false,
        status: "invalid_credential",
        message: "AZURE_OPENAI_ENDPOINT must be an https Azure resource URL.",
      };
    }
    if (azureChatModels(env).length === 0) {
      return {
        ok: false,
        status: "invalid_credential",
        message: "AZURE_OPENAI_MODELS must list at least one deployment name.",
      };
    }
  }
  if (provider === "llama" && !llamaBaseUrl(env)) {
    return {
      ok: false,
      status: "invalid_credential",
      message: "LLAMA_BASE_URL must be an https Llama endpoint, or http://127.0.0.1 for a local server.",
    };
  }
  return { ok: true, provider, credential: keyFor(provider, env)!.trim() };
}

const CHAT_PROVIDERS = ["azure", "openai", "google", "llama"] as const;

function configuredChatProviders(env: EnvLike): ChatProvider[] {
  return CHAT_PROVIDERS.filter((provider) => resolveNamed(provider, env).ok);
}

/**
 * A second API key must not silently change the provider.
 * One valid key can be used. Two valid keys require CHAT_PROVIDER.
 */
export function resolveChatProvider(env: EnvLike = process.env): ResolvedProvider | ProviderConfigError {
  const requested = env.CHAT_PROVIDER?.trim().toLowerCase();
  if (requested === "openai" || requested === "google" || requested === "azure" || requested === "llama") {
    return resolveNamed(requested, env);
  }
  if (requested) {
    return {
      ok: false,
      status: "invalid_credential",
      message: "CHAT_PROVIDER must be azure, openai, google, or llama.",
    };
  }

  const ready = configuredChatProviders(env);
  if (ready.length > 1) {
    return {
      ok: false,
      status: "not_configured",
      message: "More than one chat credential is set. Set CHAT_PROVIDER explicitly. Patient data will not move providers on its own.",
    };
  }
  if (ready.length === 1) return resolveNamed(ready[0], env);
  for (const provider of CHAT_PROVIDERS) {
    const resolved = resolveNamed(provider, env);
    if (!resolved.ok && resolved.status === "invalid_credential" && credentialState(keyFor(provider, env)) !== "missing") {
      return resolved;
    }
  }
  return {
    ok: false,
    status: "not_configured",
    message: "No chat provider is configured. Set OPENAI_API_KEY, GOOGLE_API_KEY, Azure OpenAI, or Llama.",
  };
}

export function resolveEmbeddingProvider(env: EnvLike = process.env): ResolvedProvider | ProviderConfigError {
  const requested = env.EMBEDDING_PROVIDER?.trim().toLowerCase();
  if (requested === "openai" || requested === "google") return resolveNamed(requested, env);
  if (requested) {
    return { ok: false, status: "invalid_credential", message: "EMBEDDING_PROVIDER must be openai or google. Llama is for chat." };
  }
  const openai = resolveNamed("openai", env);
  const google = resolveNamed("google", env);
  if (openai.ok && google.ok) {
    return {
      ok: false,
      status: "not_configured",
      message: "Both embedding credentials are available. Set EMBEDDING_PROVIDER so indexes are not mixed.",
    };
  }
  if (openai.ok) return openai;
  if (google.ok) return google;
  return { ok: false, status: "not_configured", message: "No embedding provider is configured." };
}

export function resolveVoiceProvider(env: EnvLike = process.env): {
  provider: VoiceProvider;
  status: ProviderStatus;
  message: string;
} {
  const requested = env.VOICE_PROVIDER?.trim().toLowerCase();
  if (requested === "browser") {
    return {
      provider: "browser",
      status: "configured_unverified",
      message: "Browser speech is the fallback. It is not the natural-voice path.",
    };
  }
  if (requested === "live") {
    const key = resolveNamed("openai", env);
    if (!key.ok) {
      return {
        provider: "browser",
        status: key.status,
        message: "GPT-Live needs a server-side OpenAI key. Browser speech is available as a labeled fallback.",
      };
    }
    return {
      provider: "live",
      status: "configured_unverified",
      message: "GPT-Live is configured and has not been verified with a live session.",
    };
  }
  return {
    provider: "browser",
    status: "configured_unverified",
    message: "VOICE_PROVIDER is unset, so the assistant stays on the labeled browser fallback.",
  };
}

export function allowCrossProviderFallback(env: EnvLike = process.env): boolean {
  return env.ALLOW_PROVIDER_FALLBACK === "true";
}

export function classifyUpstreamFailure(status: number, body: string): ProviderStatus {
  const text = body.toLowerCase();
  if (status === 401) return "invalid_credential";
  if (status === 402 || status === 403) return "permission_or_billing";
  if (status === 404 || /model/.test(text) && /not found|does not exist|unavailable/.test(text)) {
    return "model_unavailable";
  }
  if (status === 429 || status >= 500) return "temporary_failure";
  if (status >= 400 && /insufficient_quota|billing|permission/.test(text)) return "permission_or_billing";
  if (status >= 400) return "invalid_credential";
  return "verified";
}

export function statusLabel(status: ProviderStatus): string {
  switch (status) {
    case "not_configured":
      return "Not configured";
    case "configured_unverified":
      return "Saved. A live check has not been run.";
    case "verified":
      return "Verified";
    case "invalid_credential":
      return "Invalid credential";
    case "model_unavailable":
      return "Model unavailable";
    case "permission_or_billing":
      return "Permission or billing restriction";
    case "temporary_failure":
      return "Temporary upstream failure";
  }
}

export function livePricePerMinute(env: EnvLike = process.env): number | null {
  const raw = env.OPENAI_LIVE_USD_PER_MINUTE;
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}
