/**
 * Which company the clinic pays for chat and embeddings.
 * A key that happens to be present does not choose the provider,
 * and a placeholder value is not a configured key.
 */

export type ClinicProvider = "openai" | "google";
export type KeyState = "missing" | "placeholder" | "present";

export interface ServiceDiagnostic {
  role: "chat" | "embeddings" | "voice";
  provider: ClinicProvider | null;
  model: string | null;
  key: KeyState;
  connectionTested: false;
  detail: string;
}

export interface ProviderDiagnostics {
  configured: boolean;
  provider: ClinicProvider | null;
  problems: string[];
  connectionTested: false;
  billing: {
    mode: "clinic-api-key";
    signInWithChatgpt: "unavailable";
    detail: string;
  };
  chat: ServiceDiagnostic;
  embeddings: ServiceDiagnostic;
  voice: ServiceDiagnostic;
}

const PLACEHOLDERS = new Set([
  "sk-...",
  "aiza...",
  "sk-your-key",
  "your-api-key",
  "your_api_key",
  "changeme",
  "placeholder",
  "replace-me",
  "todo",
  "xxx",
]);

export function classifyKey(value: string | undefined): KeyState {
  if (!value || !value.trim()) return "missing";
  const trimmed = value.trim();
  if (trimmed.includes("...") || trimmed.includes("…")) return "placeholder";
  if (PLACEHOLDERS.has(trimmed.toLowerCase())) return "placeholder";
  if (/^(sk-|aiza)[^a-z0-9]*$/i.test(trimmed)) return "placeholder";
  return "present";
}

function keyName(provider: ClinicProvider): "OPENAI_API_KEY" | "GOOGLE_API_KEY" {
  return provider === "openai" ? "OPENAI_API_KEY" : "GOOGLE_API_KEY";
}

function readProviderName(): { provider: ClinicProvider | null; problem?: string } {
  const raw = process.env.LLM_PROVIDER?.trim() ?? "";
  if (!raw) {
    return {
      provider: null,
      problem:
        "Set LLM_PROVIDER to openai or google. A key by itself does not select a provider.",
    };
  }
  const normalized = raw.toLowerCase();
  if (normalized !== "openai" && normalized !== "google") {
    return {
      provider: null,
      problem: `LLM_PROVIDER must be openai or google. Received "${raw}".`,
    };
  }
  return { provider: normalized };
}

function chatModel(provider: ClinicProvider): string {
  if (provider === "openai") return process.env.OPENAI_MODEL?.trim() || "gpt-6-luna";
  return process.env.GOOGLE_MODEL?.trim() || "gemini-3.5-flash-lite";
}

function embeddingModel(provider: ClinicProvider): string {
  if (provider === "openai") {
    return process.env.OPENAI_EMBEDDING_MODEL?.trim() || "text-embedding-3-small";
  }
  return process.env.GOOGLE_EMBEDDING_MODEL?.trim() || "gemini-embedding-001";
}

export function describeProvider(): ProviderDiagnostics {
  const billing = {
    mode: "clinic-api-key" as const,
    signInWithChatgpt: "unavailable" as const,
    detail:
      "This clinic deployment uses its own API key on the server. Sign in with ChatGPT is not available here, and a personal plan is not used as a fallback.",
  };
  const voice: ServiceDiagnostic = {
    role: "voice",
    provider: null,
    model: null,
    key: "missing",
    connectionTested: false,
    detail:
      "No clinic voice session is configured. Spoken replies play in this browser.",
  };

  const chosen = readProviderName();
  if (!chosen.provider) {
    const idle = (role: "chat" | "embeddings"): ServiceDiagnostic => ({
      role,
      provider: null,
      model: null,
      key: "missing",
      connectionTested: false,
      detail: chosen.problem || "Provider is not set.",
    });
    return {
      configured: false,
      provider: null,
      problems: [chosen.problem || "Provider is not set."],
      connectionTested: false,
      billing,
      chat: idle("chat"),
      embeddings: idle("embeddings"),
      voice,
    };
  }

  const provider = chosen.provider;
  const name = keyName(provider);
  const key = classifyKey(process.env[name]);
  const problems: string[] = [];
  if (key === "missing") {
    problems.push(
      `Set ${name} for LLM_PROVIDER=${provider}. The key stays on the server and is never sent to the browser.`
    );
  } else if (key === "placeholder") {
    problems.push(
      `${name} is a placeholder. Put the clinic's real key in the server environment. A placeholder is not a working connection.`
    );
  }

  const model = chatModel(provider);
  const embeddings = embeddingModel(provider);
  const configured = problems.length === 0;

  return {
    configured,
    provider,
    problems,
    connectionTested: false,
    billing,
    chat: {
      role: "chat",
      provider,
      model,
      key,
      connectionTested: false,
      detail: configured
        ? `Chat is set to ${provider} model ${model}. The key is present. This process has not called the provider.`
        : problems[0],
    },
    embeddings: {
      role: "embeddings",
      provider,
      model: embeddings,
      key,
      connectionTested: false,
      detail: configured
        ? `Embeddings use the same ${provider} key and model ${embeddings}. This process has not called the provider.`
        : problems[0],
    },
    voice,
  };
}

/** The clinic's chosen provider, or an error that names what is missing. */
export function requireProvider(): ClinicProvider {
  const diagnostics = describeProvider();
  if (!diagnostics.configured || !diagnostics.provider) {
    throw new Error(diagnostics.problems.join(" "));
  }
  return diagnostics.provider;
}

/** The server-side key for the chosen provider. Never log or return this. */
export function requireProviderKey(provider: ClinicProvider): string {
  const name = keyName(provider);
  const value = process.env[name]?.trim() ?? "";
  if (classifyKey(value) !== "present") {
    throw new Error(describeProvider().problems.join(" ") || `${name} is not configured.`);
  }
  return value;
}
