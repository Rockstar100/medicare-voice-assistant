import { NextResponse } from "next/server";
import { initializeVectorStore } from "@/lib/rag/vector-store";

/**
 * Warmup endpoint to precompute embeddings at startup
 * This can be called by deployment hooks or health checks
 */
export async function GET() {
  try {
    await initializeVectorStore();
    return NextResponse.json({
      success: true,
      message: "Vector store warmed up successfully",
    });
  } catch (error) {
    console.error("Error warming up vector store:", error);
    return NextResponse.json(
      { error: "Failed to warm up" },
      { status: 500 }
    );
  }
}
