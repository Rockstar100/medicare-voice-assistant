import { classifyUpstreamFailure, llamaBaseUrl, llamaModel, type ChatProvider, type ProviderStatus } from "./config";
import { getGoogleModel, getOpenAIEmbeddingModel, getOpenAIModel } from "../rag/models";

export async function probeProvider(options: {
  provider: ChatProvider | "live" | "embeddings";
  credential: string;
  fetchImpl?: typeof fetch;
}): Promise<ProviderStatus> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const model =
    options.provider === "google"
      ? getGoogleModel()
      : options.provider === "embeddings"
        ? getOpenAIEmbeddingModel()
        : options.provider === "live"
          ? process.env.OPENAI_LIVE_MODEL || "gpt-live-1.1"
          : getOpenAIModel();

  try {
    if (options.provider === "google") {
      const response = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`, {
        headers: { "x-goog-api-key": options.credential },
      });
      const body = await response.text();
      return response.ok ? "verified" : classifyUpstreamFailure(response.status, body);
    }
    const base = options.provider === "llama" ? llamaBaseUrl() : "https://api.openai.com/v1";
    const probed = options.provider === "llama" ? llamaModel() : model;
    if (!base) return "invalid_credential";
    const response = await fetchImpl(`${base}/models/${encodeURIComponent(probed)}`, {
      headers: { Authorization: `Bearer ${options.credential}` },
    });
    const body = await response.text();
    return response.ok ? "verified" : classifyUpstreamFailure(response.status, body);
  } catch {
    return "temporary_failure";
  }
}
