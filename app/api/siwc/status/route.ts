import { NextResponse } from "next/server";
import { capabilityReport, evaluateSiwc } from "@/lib/siwc/adapter";

export async function GET(request: Request) {
  const host = request.headers.get("host") || "";
  const decision = evaluateSiwc(process.env, host);
  return NextResponse.json({
    ...capabilityReport(process.env, host),
    available: decision.available,
    button: decision.available,
  });
}
