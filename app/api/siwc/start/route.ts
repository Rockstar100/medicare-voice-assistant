import { NextRequest, NextResponse } from "next/server";
import { authorizeUrl, createPkce, evaluateSiwc } from "@/lib/siwc/adapter";

export async function POST(request: NextRequest) {
  const host = request.headers.get("host") || "";
  const decision = evaluateSiwc(process.env, host);
  if (!decision.available) {
    return NextResponse.json({ available: false, reason: decision.reason, button: false }, { status: 403 });
  }
  const pkce = createPkce();
  const redirectUri = `http://127.0.0.1:${host.split(":")[1] || "3000"}/api/siwc/callback`;
  const url = authorizeUrl({
    redirectUri,
    challenge: pkce.challenge,
    state: pkce.state,
    nonce: pkce.nonce,
    hostId: process.env.SIWC_HOST_ID || "urn:uuid:00000000-0000-4000-8000-000000000001",
  });
  const response = NextResponse.json({ available: true, url });
  response.headers.set(
    "Set-Cookie",
    `mc_siwc=${encodeURIComponent(JSON.stringify({ state: pkce.state, nonce: pkce.nonce, verifier: pkce.verifier, redirectUri }))}; HttpOnly; SameSite=Lax; Path=/; Max-Age=600`
  );
  return response;
}
