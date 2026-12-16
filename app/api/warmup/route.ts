import { NextResponse } from "next/server";
import { resolveEmbeddingProvider } from "@/lib/providers/config";
import { initializeVectorStore } from "@/lib/rag/vector-store";

/**
 * Warmup endpoint to precompute embeddings at startup.
 * This can be called by deployment hooks. It does nothing when embeddings are not configured.
 */
export async function GET() {
  const embeddings = resolveEmbeddingProvider();
  if (!embeddings.ok) {
    return NextResponse.json({ success: false, status: embeddings.status, message: embeddings.message });
  }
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
