/**
 * Next.js instrumentation hook
 * Runs once when the server starts, before any requests
 */

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // Skip warmup until chat and embeddings name one provider and a real key.
    const { describeProvider } = await import('./lib/provider-config');
    if (!describeProvider().configured) {
      console.log('Skipping vector store warmup (provider is not configured)');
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
