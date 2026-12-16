import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";
import { OpenAIEmbeddings } from "@langchain/openai";
import { resolveEmbeddingProvider } from "../providers/config";
import { getGoogleEmbeddingModel, getOpenAIEmbeddingModel } from "./models";

export async function getEmbeddings() {
  const resolved = resolveEmbeddingProvider();
  if (!resolved.ok) {
    throw new Error(resolved.message);
  }
  if (resolved.provider === "openai") {
    // Use env var if set, otherwise default to text-embedding-3-small (current)
    const modelName = getOpenAIEmbeddingModel();
    return new OpenAIEmbeddings({
      openAIApiKey: resolved.credential,
      modelName,
    });
  }
  if (resolved.provider === "google") {
    // Use env var if set, otherwise default to gemini-embedding-001 (text-only, stable)
    const modelName = getGoogleEmbeddingModel();
    return new GoogleGenerativeAIEmbeddings({
      apiKey: resolved.credential,
      modelName,
    });
  }
  throw new Error("No embedding provider is configured.");
}
