import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";
import { OpenAIEmbeddings } from "@langchain/openai";
import { getGoogleEmbeddingModel, getOpenAIEmbeddingModel } from "./models";

export async function getEmbeddings() {
  if (process.env.OPENAI_API_KEY) {
    // Use env var if set, otherwise default to text-embedding-3-small (current)
    const modelName = getOpenAIEmbeddingModel();
    return new OpenAIEmbeddings({
      openAIApiKey: process.env.OPENAI_API_KEY,
      modelName,
    });
  } else if (process.env.GOOGLE_API_KEY) {
    // Use env var if set, otherwise default to gemini-embedding-001 (text-only, stable)
    const modelName = getGoogleEmbeddingModel();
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
