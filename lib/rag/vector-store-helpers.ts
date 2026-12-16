import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";
import { OpenAIEmbeddings } from "@langchain/openai";
import { requireProvider, requireProviderKey } from "../provider-config";
import { getGoogleEmbeddingModel, getOpenAIEmbeddingModel } from "./models";

export async function getEmbeddings() {
  const provider = requireProvider();
  if (provider === "openai") {
    return new OpenAIEmbeddings({
      openAIApiKey: requireProviderKey("openai"),
      modelName: getOpenAIEmbeddingModel(),
    });
  }
  return new GoogleGenerativeAIEmbeddings({
    apiKey: requireProviderKey("google"),
    modelName: getGoogleEmbeddingModel(),
  });
}
