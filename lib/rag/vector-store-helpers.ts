import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";
import { OpenAIEmbeddings } from "@langchain/openai";

export async function getEmbeddings() {
  if (process.env.OPENAI_API_KEY) {
    // Use env var if set, otherwise default to text-embedding-3-small (current)
    const modelName = process.env.OPENAI_EMBEDDING_MODEL || "text-embedding-3-small";
    return new OpenAIEmbeddings({
      openAIApiKey: process.env.OPENAI_API_KEY,
      modelName,
    });
  } else if (process.env.GOOGLE_API_KEY) {
    // Use env var if set, otherwise default to gemini-embedding-001 (text-only, stable)
    const modelName = process.env.GOOGLE_EMBEDDING_MODEL || "gemini-embedding-001";
    return new GoogleGenerativeAIEmbeddings({
      apiKey: process.env.GOOGLE_API_KEY,
      modelName,
    });
  } else {
    throw new Error(
      "No API key found for embeddings. Set OPENAI_API_KEY or GOOGLE_API_KEY"
    );
  }
}
