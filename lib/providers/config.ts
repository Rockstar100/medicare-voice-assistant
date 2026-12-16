export type ChatProvider = "openai" | "google";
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
  return provider === "openai" ? env.OPENAI_API_KEY : env.GOOGLE_API_KEY;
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
      message: `Set ${provider === "openai" ? "OPENAI_API_KEY" : "GOOGLE_API_KEY"} for the ${provider} provider.`,
    };
  }
  if (state === "placeholder") {
    return {
      ok: false,
      status: "invalid_credential",
      message: `The ${provider} credential is a placeholder. Replace it with a real key or leave it empty.`,
    };
  }
  return { ok: true, provider, credential: keyFor(provider, env)!.trim() };
}

/**
 * A second API key must not silently change the provider.
 * One valid key can be used. Two valid keys require CHAT_PROVIDER.
 */
export function resolveChatProvider(env: EnvLike = process.env): ResolvedProvider | ProviderConfigError {
  const requested = env.CHAT_PROVIDER?.trim().toLowerCase();
  if (requested === "openai" || requested === "google") return resolveNamed(requested, env);
  if (requested) {
    return {
      ok: false,
      status: "invalid_credential",
      message: "CHAT_PROVIDER must be openai or google.",
    };
  }

  const openai = resolveNamed("openai", env);
  const google = resolveNamed("google", env);
  if (openai.ok && google.ok) {
    return {
      ok: false,
      status: "not_configured",
      message: "Both OpenAI and Gemini keys are set. Set CHAT_PROVIDER explicitly. Patient data will not move providers on its own.",
    };
  }
  if (openai.ok) return openai;
  if (google.ok) return google;
  if (openai.status === "invalid_credential") return openai;
  if (google.status === "invalid_credential") return google;
  return {
    ok: false,
    status: "not_configured",
    message: "No chat provider is configured. Set OPENAI_API_KEY or GOOGLE_API_KEY.",
  };
}

export function resolveEmbeddingProvider(env: EnvLike = process.env): ResolvedProvider | ProviderConfigError {
  const requested = env.EMBEDDING_PROVIDER?.trim().toLowerCase();
  if (requested === "openai" || requested === "google") return resolveNamed(requested, env);
  if (requested) {
    return { ok: false, status: "invalid_credential", message: "EMBEDDING_PROVIDER must be openai or google." };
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
      return "Configured, not verified";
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
