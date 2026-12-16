/**
 * Next.js instrumentation hook
 * Runs once when the server starts, before any requests
 */

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { resolveEmbeddingProvider } = await import("./lib/providers/config");
    if (!resolveEmbeddingProvider().ok) {
      console.log("Skipping vector store warmup (embeddings are not configured)");
      return;
    }

    // Warm up vector store on server start
    const { initializeVectorStore } = await import('./lib/rag/vector-store');
    
    // Fire and forget - don't block server startup
    initializeVectorStore().catch((error) => {
      console.error('Failed to warm up vector store on startup:', error);
    });
  }
}
