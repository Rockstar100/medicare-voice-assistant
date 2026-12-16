import crypto from "crypto";

export const PLAN_SCOPE = "chatgpt.tokens.use.direct";
export const AUTHORIZE_URL = "https://auth.openai.com/api/accounts/authorize";
export const TOKEN_URL = "https://auth.openai.com/api/accounts/oauth/token";
export const JWKS_URL = "https://auth.openai.com/.well-known/jwks.json";
export const ISSUER = "https://auth.openai.com";
export const RESPONSES_URL = "https://api.openai.com/v1/responses";

const UNSUPPORTED = [
  "background",
  "conversation",
  "max_output_tokens",
  "max_tool_calls",
  "metadata",
  "moderation",
  "multi_agent",
  "prompt",
  "prompt_cache_retention",
  "safety_identifier",
  "temperature",
  "top_logprobs",
  "top_p",
  "truncation",
  "user",
] as const;

export interface SiwcAccount {
  sub: string;
  email: string | null;
  scopes: string[];
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  clientId?: string | null;
}

/** Public signing key from OpenAI's JWKS, including the key id used to verify the token. */
export interface SigningJwk {
  kid?: string;
  kty?: string;
  n?: string;
  e?: string;
  alg?: string;
  use?: string;
  [key: string]: unknown;
}

export interface SiwcAttempt {
  state: string;
  nonce: string;
  verifier: string;
  redirectUri: string;
  createdAt: number;
}

function requestHostname(host: string): string {
  return host.replace(/^https?:\/\//, "").split("/")[0].split(":")[0];
}

export function siwcHostKind(host: string): "loopback" | "vercel" | "other" {
  const hostname = requestHostname(host);
  if (hostname === "127.0.0.1") return "loopback";
  if (hostname.endsWith(".vercel.app")) return "vercel";
  return "other";
}

/** Callback for this request. Loopback stays on http://127.0.0.1. The Vercel clinic uses https on its own host. */
export function siwcCallbackUri(hostHeader: string): string | null {
  const host = hostHeader.split(",")[0].trim();
  const kind = siwcHostKind(host);
  if (kind === "loopback") {
    const port = host.includes(":") ? host.slice(host.lastIndexOf(":") + 1) : "3000";
    return `http://127.0.0.1:${port}/api/siwc/callback`;
  }
  if (kind === "vercel") return `https://${requestHostname(host)}/api/siwc/callback`;
  return null;
}

export function evaluateSiwc(env: NodeJS.ProcessEnv, host: string): { available: true } | { available: false; reason: string } {
  const usage = env.CHATGPT_PLAN_USAGE;
  if (usage !== "local" && usage !== "vercel") {
    return {
      available: false,
      reason:
        "Set CHATGPT_PLAN_USAGE=local and SIWC_ENCRYPTION_KEY to use your own ChatGPT plan on this computer at http://127.0.0.1 or on this Vercel clinic. Voice stays on the clinic setup.",
    };
  }
  if (siwcHostKind(host) === "other") {
    return {
      available: false,
      reason:
        "ChatGPT sign-in runs at http://127.0.0.1 and on this Vercel clinic. Voice stays on the clinic setup.",
    };
  }
  if (!env.SIWC_ENCRYPTION_KEY) {
    return {
      available: false,
      reason: "SIWC_ENCRYPTION_KEY is required before your ChatGPT token can be stored. The clinic API key is not used in its place.",
    };
  }
  return { available: true };
}

export function capabilityReport(env: NodeJS.ProcessEnv, host: string) {
  const siwc = evaluateSiwc(env, host);
  return {
    identity: "not_connected" as const,
    planText: siwc.available ? ("not_connected" as const) : ("not_available" as const),
    reason: siwc.available ? undefined : siwc.reason,
    voiceUsesPlan: false,
    embeddingsUsePlan: false,
  };
}

function base64url(bytes: Buffer): string {
  return bytes.toString("base64url");
}

export function createPkce() {
  const verifier = base64url(crypto.randomBytes(32));
  const challenge = base64url(crypto.createHash("sha256").update(verifier).digest());
  return { verifier, challenge, state: base64url(crypto.randomBytes(16)), nonce: base64url(crypto.randomBytes(16)) };
}

export function authorizeUrl(input: {
  redirectUri: string;
  challenge: string;
  state: string;
  nonce: string;
  clientId?: string;
  hostId: string;
}): string {
  const canonical = siwcCallbackUri(new URL(input.redirectUri).host);
  if (!canonical || input.redirectUri !== canonical) {
    throw new Error("Redirect URI must be the loopback callback or this Vercel clinic callback.");
  }
  const params = new URLSearchParams({
    client_id: input.clientId || "dynamic_agent_client",
    response_type: "code",
    redirect_uri: input.redirectUri,
    scope: `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`,
    resource: "https://api.openai.com/v1",
    state: input.state,
    nonce: input.nonce,
    code_challenge: input.challenge,
    code_challenge_method: "S256",
    ext_agent_host_id: input.hostId,
    agent_name_hint: "MediCare Receptionist",
  });
  return `${AUTHORIZE_URL}?${params.toString()}`;
}

export function buildResponsesBody(model: string, input: { role: "user" | "developer"; content: string }[]) {
  return { model, input, store: false as const, stream: true as const };
}

export function assertResponsesBody(body: Record<string, unknown>): void {
  if (body.store !== false || body.stream !== true) throw new Error("Plan requests must set store false and stream true.");
  for (const field of UNSUPPORTED) {
    if (field in body) throw new Error(`Unsupported plan field: ${field}`);
  }
  if (!Array.isArray(body.input)) throw new Error("Plan input must be an array.");
}

export interface TokenStore {
  save(account: SiwcAccount): Promise<void>;
  get(sub: string): Promise<SiwcAccount | null>;
  delete(sub: string): Promise<void>;
}

export function memoryTokenStore(): TokenStore & { all(): SiwcAccount[] } {
  const accounts = new Map<string, SiwcAccount>();
  return {
    async save(account) {
      accounts.set(account.sub, account);
    },
    async get(sub) {
      return accounts.get(sub) ?? null;
    },
    async delete(sub) {
      accounts.delete(sub);
    },
    all() {
      return [...accounts.values()];
    },
  };
}

export function encryptToken(plain: string, secret: string): string {
  const key = crypto.createHash("sha256").update(secret).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
}

export function decryptToken(payload: string, secret: string): string {
  const raw = Buffer.from(payload, "base64url");
  const key = crypto.createHash("sha256").update(secret).digest();
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}

export class PlanRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlanRequestError";
  }
}

/**
 * Sends a Responses request with the patient's ChatGPT token.
 * It refuses voice, embeddings, and the clinic API key.
 */
export async function sendPlanText(options: {
  account: SiwcAccount | null;
  model: string;
  input: { role: "user" | "developer"; content: string }[];
  fetchImpl?: typeof fetch;
  clinicApiKey?: string;
  now?: Date;
}): Promise<{ status: number }> {
  const account = options.account;
  if (!account) throw new PlanRequestError("not_connected");
  if (!account.scopes.includes(PLAN_SCOPE)) throw new PlanRequestError("missing_scope");
  if (account.expiresAt && options.now && new Date(account.expiresAt).getTime() <= options.now.getTime()) {
    throw new PlanRequestError("expired");
  }
  const body = buildResponsesBody(options.model, options.input);
  assertResponsesBody(body);
  const fetchImpl = options.fetchImpl ?? fetch;
  const clinicKey = options.clinicApiKey;
  if (clinicKey && account.accessToken === clinicKey) throw new PlanRequestError("refusing_clinic_key");
  const response = await fetchImpl(RESPONSES_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${account.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  return { status: response.status };
}

/**
 * Refresh uses only the account's refresh token. A failure stays expired
 * and never falls back to the clinic API key.
 */
export async function refreshPlanToken(options: {
  account: SiwcAccount;
  fetchImpl: typeof fetch;
  clinicApiKey?: string;
}): Promise<SiwcAccount> {
  if (!options.account.refreshToken) throw new PlanRequestError("refresh_failed");
  if (options.clinicApiKey && options.account.refreshToken === options.clinicApiKey) {
    throw new PlanRequestError("refusing_clinic_key");
  }
  const response = await options.fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: options.account.refreshToken,
      client_id: options.account.clientId || "dynamic_agent_client",
    }),
  });
  if (!response.ok) throw new PlanRequestError("refresh_failed");
  const data = (await response.json()) as { access_token?: string; expires_at?: string };
  if (!data.access_token || (options.clinicApiKey && data.access_token === options.clinicApiKey)) {
    throw new PlanRequestError("refresh_failed");
  }
  return {
    ...options.account,
    accessToken: data.access_token,
    expiresAt: data.expires_at ?? options.account.expiresAt,
  };
}

export interface ExchangedTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  idToken: string;
  scopes: string[];
}

/**
 * Exchanges a loopback authorization code. The issued client id must be an
 * oaiapp_ id from the callback. The clinic API key is never sent.
 */
export async function exchangeAuthorizationCode(options: {
  code: string;
  verifier: string;
  redirectUri: string;
  clientId: string;
  fetchImpl?: typeof fetch;
  clinicApiKey?: string;
}): Promise<ExchangedTokens> {
  if (!options.clientId.startsWith("oaiapp_")) throw new PlanRequestError("incomplete_registration");
  if (options.clinicApiKey && options.code === options.clinicApiKey) throw new PlanRequestError("refusing_clinic_key");
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: options.clientId,
      code: options.code,
      code_verifier: options.verifier,
      redirect_uri: options.redirectUri,
      resource: "https://api.openai.com/v1",
    }),
  });
  if (!response.ok) throw new PlanRequestError("exchange_failed");
  const data = (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    id_token?: string;
    scope?: string;
  };
  if (!data.access_token || !data.id_token) throw new PlanRequestError("exchange_failed");
  if (options.clinicApiKey && (data.access_token === options.clinicApiKey || data.refresh_token === options.clinicApiKey)) {
    throw new PlanRequestError("refusing_clinic_key");
  }
  const expiresAt =
    typeof data.expires_in === "number" ? new Date(Date.now() + data.expires_in * 1000).toISOString() : null;
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    expiresAt,
    idToken: data.id_token,
    scopes: (data.scope ?? "").split(/\s+/).filter(Boolean),
  };
}

export function verifyIdToken(
  token: string,
  jwk: SigningJwk,
  expected: { nonce: string; audience: string; now?: Date }
): { sub: string; email: string | null; name: string | null } {
  const parts = token.split(".");
  if (parts.length !== 3) throw new PlanRequestError("invalid_id_token");
  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  let header: { alg?: string };
  let claims: { iss?: string; aud?: string | string[]; nonce?: string; exp?: number; sub?: string; email?: string; name?: string };
  try {
    header = JSON.parse(Buffer.from(encodedHeader, "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
  } catch {
    throw new PlanRequestError("invalid_id_token");
  }
  if (header.alg !== "RS256") throw new PlanRequestError("invalid_id_token");
  const key = crypto.createPublicKey({ key: jwk, format: "jwk" });
  const valid = crypto.verify(
    "RSA-SHA256",
    Buffer.from(`${encodedHeader}.${encodedPayload}`),
    key,
    Buffer.from(encodedSignature, "base64url")
  );
  if (!valid) throw new PlanRequestError("invalid_id_token");
  const audience = claims.aud;
  const audienceOk = audience === expected.audience || (Array.isArray(audience) && audience.includes(expected.audience));
  const now = expected.now ?? new Date();
  if (claims.iss !== ISSUER || !audienceOk || claims.nonce !== expected.nonce) throw new PlanRequestError("invalid_id_token");
  if (typeof claims.exp !== "number" || claims.exp * 1000 <= now.getTime() || !claims.sub) {
    throw new PlanRequestError("invalid_id_token");
  }
  return {
    sub: claims.sub,
    email: typeof claims.email === "string" ? claims.email : null,
    name: typeof claims.name === "string" ? claims.name : null,
  };
}

export function callbackError(params: URLSearchParams, attempt: SiwcAttempt | null): string | null {
  if (!attempt || params.get("state") !== attempt.state) return "state_mismatch";
  const error = params.get("error");
  if (error) return error;
  if (!params.get("code")) return "missing_code";
  return null;
}
