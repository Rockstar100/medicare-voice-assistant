import { NextResponse } from "next/server";
import { describeProvider } from "@/lib/provider-config";

export async function GET() {
  const diagnostics = describeProvider();
  const body = {
    status: diagnostics.configured ? "configured" : "misconfigured",
    provider: diagnostics.provider,
    hasApiKey: diagnostics.configured,
    connectionTested: false as const,
    problems: diagnostics.problems,
    billing: diagnostics.billing,
    chat: diagnostics.chat,
    embeddings: diagnostics.embeddings,
    voice: diagnostics.voice,
  };

  if (!diagnostics.configured) {
    return NextResponse.json(body, { status: 503 });
  }
  return NextResponse.json(body);
}
