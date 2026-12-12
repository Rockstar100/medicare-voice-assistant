/**
 * Next.js instrumentation hook
 * Runs once when the server starts, before any requests
 */

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // Skip warmup in test environment if no API key is configured
    if (!process.env.OPENAI_API_KEY && !process.env.GOOGLE_API_KEY) {
      console.log('Skipping vector store warmup (no API key configured)');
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
