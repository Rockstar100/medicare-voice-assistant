import { NextRequest, NextResponse } from "next/server";
import { AUTH_COOKIE, authCookieOptions, createSessionToken } from "@/lib/auth/session";
import { getDatabase } from "@/lib/db/client";
import { prepareDatabase } from "@/lib/db/migrate";
import {
  callbackError,
  encryptToken,
  evaluateSiwc,
  exchangeAuthorizationCode,
  JWKS_URL,
  verifyIdToken,
  type SigningJwk,
  type SiwcAttempt,
} from "@/lib/siwc/adapter";

function fail(request: NextRequest, reason: string) {
  const url = new URL("/login", request.url);
  url.searchParams.set("siwc", reason);
  const response = NextResponse.redirect(url);
  response.cookies.set("mc_siwc", "", { httpOnly: true, path: "/", maxAge: 0 });
  return response;
}

export async function GET(request: NextRequest) {
  const host = request.headers.get("host") || "";
  if (!evaluateSiwc(process.env, host).available) return fail(request, "unavailable");

  const raw = request.cookies.get("mc_siwc")?.value;
  let attempt: SiwcAttempt | null = null;
  try {
    attempt = raw ? (JSON.parse(decodeURIComponent(raw)) as SiwcAttempt) : null;
  } catch {
    attempt = null;
  }
  const params = request.nextUrl.searchParams;
  const error = callbackError(params, attempt);
  if (error || !attempt) return fail(request, error || "state_mismatch");

  try {
    const clientId = params.get("client_id") || "";
    const tokens = await exchangeAuthorizationCode({
      code: params.get("code") || "",
      verifier: attempt.verifier,
      redirectUri: attempt.redirectUri,
      clientId,
      clinicApiKey: process.env.OPENAI_API_KEY,
    });
    const jwksResponse = await fetch(JWKS_URL);
    if (!jwksResponse.ok) return fail(request, "invalid_id_token");
    const jwks = (await jwksResponse.json()) as { keys?: SigningJwk[] };
    const header = JSON.parse(Buffer.from(tokens.idToken.split(".")[0], "base64url").toString("utf8")) as { kid?: string };
    const jwk = jwks.keys?.find((key) => key.kid === header.kid);
    if (!jwk) return fail(request, "invalid_id_token");
    const identity = verifyIdToken(tokens.idToken, jwk, { nonce: attempt.nonce, audience: clientId });

    const secret = process.env.SIWC_ENCRYPTION_KEY;
    const database = await getDatabase();
    if (database && secret) {
      await prepareDatabase(database);
      await database.query(
        `INSERT INTO siwc_accounts (sub, email, scopes, access_token_enc, refresh_token_enc, expires_at, updated_at, client_id, id_token_enc)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (sub) DO UPDATE SET
           email = EXCLUDED.email,
           scopes = EXCLUDED.scopes,
           access_token_enc = EXCLUDED.access_token_enc,
           refresh_token_enc = EXCLUDED.refresh_token_enc,
           expires_at = EXCLUDED.expires_at,
           updated_at = EXCLUDED.updated_at,
           client_id = EXCLUDED.client_id,
           id_token_enc = EXCLUDED.id_token_enc`,
        [
          identity.sub,
          identity.email,
          tokens.scopes.join(" "),
          encryptToken(tokens.accessToken, secret),
          tokens.refreshToken ? encryptToken(tokens.refreshToken, secret) : null,
          tokens.expiresAt,
          new Date().toISOString(),
          clientId,
          encryptToken(tokens.idToken, secret),
        ]
      );
    }

    const response = NextResponse.redirect(new URL("/", request.url));
    response.cookies.set(
      AUTH_COOKIE,
      createSessionToken({
        userId: `siwc:${identity.sub}`,
        email: identity.email || "chatgpt-patient@medicare.clinic",
        name: identity.name || identity.email || "ChatGPT patient",
        role: "patient",
      }),
      authCookieOptions()
    );
    response.cookies.set("mc_siwc", "", { httpOnly: true, path: "/", maxAge: 0 });
    return response;
  } catch {
    return fail(request, "exchange_failed");
  }
}
