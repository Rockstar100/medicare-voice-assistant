import { NextResponse } from "next/server";
import { getAvailableProvider } from "@/lib/rag/llm";

export async function GET() {
  try {
    const provider = getAvailableProvider();
    return NextResponse.json({
      status: "ok",
      provider,
      hasApiKey: true,
    });
  } catch (error) {
    return NextResponse.json(
      {
        status: "error",
        hasApiKey: false,
        message: error instanceof Error ? error.message : "No API key configured",
      },
      { status: 503 }
    );
  }
}
