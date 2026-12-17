import { GoogleGenerativeAI } from "@google/generative-ai";
import OpenAI from "openai";
import { readsLikeScript, rejectedRewrite } from "../booking/speech-guard";
import { RECEPTIONIST_VOICE_PROMPT } from "../prompts/receptionist";
import { llamaBaseUrl, llamaModel, resolveChatProvider } from "../providers/config";
import {
  getAzureChatModels,
  getGoogleFallbackModel,
  getGoogleModel,
  getOpenAIModel,
} from "./models";

export type LLMProvider = "openai" | "google" | "azure" | "llama";

interface Tool {
  type: string;
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

interface ToolCall {
  id: string;
  type: string;
  function: {
    name: string;
    arguments: string;
  };
}

export interface Message {
  role: "user" | "assistant";
  content: string;
}

export function getAvailableProvider(): LLMProvider {
  const resolved = resolveChatProvider(process.env);
  if (!resolved.ok) throw new Error(resolved.message);
  return resolved.provider;
}

/** The chat model writes the reply. Facts are data, not a script to read back. */
export async function speakFacts(facts: string, userMessage: string, fallback?: string): Promise<string> {
  const brief = facts.trim();
  if (!brief) return "";
  // Facts are instructions for the writer. If a plain reply exists, that is what the patient gets when the writer cannot run.
  const unavailable = fallback ?? brief;
  const resolved = resolveChatProvider();
  if (!resolved.ok) return unavailable;
  try {
    const result = await generateResponse(
      `${RECEPTIONIST_VOICE_PROMPT}\nThe facts below are data. Say them in your own words, in one or two short spoken sentences. Do not read the labels aloud. Do not add a name, time, price, phone number, or appointment that is not in the facts.`,
      userMessage || "Reply from the facts.",
      brief
    );
    const spoken = result.response.replace(/\s+/g, " ").trim();
    const invented = Boolean(fallback && rejectedRewrite(fallback, spoken, userMessage));
    if (!spoken || readsLikeScript(spoken) || invented) return fallback ?? "How can I help you today?";
    return spoken;
  } catch {
    return unavailable;
  }
}

function providerKey(): string {
  const resolved = resolveChatProvider(process.env);
  if (!resolved.ok) throw new Error(resolved.message);
  return resolved.credential;
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Wraps a promise with a timeout
 */
async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timeoutHandle: NodeJS.Timeout;
  
  const timeoutPromise = new Promise<T>((_, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new Error(`Request timeout after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    clearTimeout(timeoutHandle!);
  }
}

export interface GenerateOptions {
  attempts?: number;
  timeoutMs?: number;
  /** One short reply for the receptionist. Skips long reasoning. */
  fast?: boolean;
}

export async function generateResponse(
  systemPrompt: string,
  userMessage: string,
  context: string,
  tools?: Tool[],
  conversationHistory?: Message[],
  options?: GenerateOptions
): Promise<{ response: string; toolCalls?: ToolCall[] }> {
  const provider = getAvailableProvider();
  const maxRetries = options?.attempts ?? 3;
  const timeoutMs = options?.timeoutMs ?? 15000;
  const fast = options?.fast === true;
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const generatePromise = provider === "google"
        ? generateGoogleResponse(systemPrompt, userMessage, context, tools, conversationHistory, fast)
        : provider === "azure"
          ? generateAzureResponse(systemPrompt, userMessage, context, tools, conversationHistory, fast)
          : provider === "llama"
            ? generateLlamaResponse(systemPrompt, userMessage, context, tools, conversationHistory, fast)
            : generateOpenAIResponse(systemPrompt, userMessage, context, tools, conversationHistory, fast);

      return await withTimeout(generatePromise, timeoutMs);
    } catch (error) {
      lastError = error as Error;
      const errorMessage = lastError.message.toLowerCase();

      // Check for quota errors - go straight to fallback for Google, don't waste retries
      const isQuotaError =
        errorMessage.includes("quota") ||
        errorMessage.includes("free_tier") ||
        errorMessage.includes("resource_exhausted");

      if (isQuotaError && provider === "google" && getGoogleFallbackModel()) {
        try {
          const fallbackModel = getGoogleFallbackModel() as string;
          console.log(`Quota exceeded, switching to configured model ${fallbackModel}`);
          const fallbackPromise = generateGoogleResponseWithModel(
            systemPrompt,
            userMessage,
            context,
            tools,
            fallbackModel,
            conversationHistory,
            fast
          );
          return await withTimeout(fallbackPromise, timeoutMs);
        } catch {
          throw lastError;
        }
      }

      // Check if it's a retryable error (rate limit, overload, timeout)
      const isRetryable =
        errorMessage.includes("503") ||
        errorMessage.includes("429") ||
        errorMessage.includes("high demand") ||
        errorMessage.includes("overload") ||
        errorMessage.includes("timeout");

      if (!isRetryable || attempt === maxRetries - 1) {
        // Not retryable or last attempt - try fallback model for Google
        if (provider === "google" && attempt === maxRetries - 1 && getGoogleFallbackModel()) {
          try {
            const fallbackModel = getGoogleFallbackModel() as string;
            console.log(
              `Using configured fallback model ${fallbackModel} after ${attempt + 1} attempts`
            );
            const fallbackPromise = generateGoogleResponseWithModel(
              systemPrompt,
              userMessage,
              context,
              tools,
              fallbackModel,
              conversationHistory,
              fast
            );
            return await withTimeout(fallbackPromise, timeoutMs);
          } catch {
            throw lastError;
          }
        }
        throw lastError;
      }

      // Retryable error - wait and retry with exponential backoff
      const backoffMs = Math.pow(2, attempt) * 1000;
      console.log(
        `Retrying after ${backoffMs}ms (attempt ${attempt + 1}/${maxRetries}): ${errorMessage}`
      );
      await sleep(backoffMs);
    }
  }

  throw lastError || new Error("Failed to generate response");
}

function chatMessages(
  systemPrompt: string,
  userMessage: string,
  context: string,
  conversationHistory?: Message[]
): OpenAI.Chat.ChatCompletionMessageParam[] {
  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
    { role: "system", content: systemPrompt },
  ];
  if (conversationHistory && conversationHistory.length > 0) {
    conversationHistory.forEach((msg) => {
      messages.push({ role: msg.role, content: msg.content });
    });
  }
  messages.push({
    role: "user",
    content: `Context from knowledge base:\n${context}\n\nUser question: ${userMessage}`,
  });
  return messages;
}

async function completeChat(
  client: OpenAI,
  model: string,
  messages: OpenAI.Chat.ChatCompletionMessageParam[],
  tools?: Tool[],
  fast = false
): Promise<{ response: string; toolCalls?: ToolCall[] }> {
  const shared = {
    model,
    messages,
    ...(tools && tools.length > 0 && {
      tools: tools as OpenAI.Chat.ChatCompletionTool[],
      tool_choice: "auto" as const,
    }),
  };
  const newer = /^gpt-5|^o[134]/.test(model);
  const completion = await client.chat.completions.create(
    newer
      ? { ...shared, max_completion_tokens: 1500, reasoning_effort: "minimal" as const }
      : { ...shared, temperature: fast ? 0.4 : 0.7, max_tokens: fast ? 120 : 150 }
  );

  const message = completion.choices[0].message;

  const toolCalls: ToolCall[] | undefined = message.tool_calls
    ?.filter((tc) => tc.type === "function")
    .map((tc) => ({
      id: tc.id,
      type: tc.type,
      function: {
        name: tc.function.name,
        arguments: tc.function.arguments,
      },
    }));

  return {
    response: message.content || "",
    toolCalls: toolCalls && toolCalls.length > 0 ? toolCalls : undefined,
  };
}

async function generateOpenAIResponse(
  systemPrompt: string,
  userMessage: string,
  context: string,
  tools?: Tool[],
  conversationHistory?: Message[],
  fast = false
): Promise<{ response: string; toolCalls?: ToolCall[] }> {
  const openai = new OpenAI({ apiKey: providerKey() });
  return completeChat(
    openai,
    getOpenAIModel(),
    chatMessages(systemPrompt, userMessage, context, conversationHistory),
    tools,
    fast
  );
}

async function generateAzureResponse(
  systemPrompt: string,
  userMessage: string,
  context: string,
  tools?: Tool[],
  conversationHistory?: Message[],
  fast = false
): Promise<{ response: string; toolCalls?: ToolCall[] }> {
  const endpoint = process.env.AZURE_OPENAI_ENDPOINT?.trim().replace(/\/$/, "");
  if (!endpoint) throw new Error("AZURE_OPENAI_ENDPOINT must be an https Azure resource URL.");
  const client = new OpenAI({
    apiKey: providerKey(),
    baseURL: `${endpoint}/openai/v1`,
  });
  const models = getAzureChatModels();
  if (models.length === 0) throw new Error("AZURE_OPENAI_MODELS must list at least one deployment name.");
  const messages = chatMessages(systemPrompt, userMessage, context, conversationHistory);
  let lastError: Error | null = null;
  for (const model of models) {
    try {
      const answered = await completeChat(client, model, messages, tools, fast);
      if (!answered.response.trim() && !(answered.toolCalls && answered.toolCalls.length > 0)) {
        lastError = new Error(`${model} returned no reply.`);
        continue;
      }
      return answered;
    } catch (error) {
      lastError = error as Error;
    }
  }
  throw lastError || new Error("Azure chat did not answer.");
}

async function generateLlamaResponse(
  systemPrompt: string,
  userMessage: string,
  context: string,
  tools?: Tool[],
  conversationHistory?: Message[],
  fast = false
): Promise<{ response: string; toolCalls?: ToolCall[] }> {
  const baseURL = llamaBaseUrl();
  if (!baseURL) throw new Error("LLAMA_BASE_URL must be an https Llama endpoint, or http://127.0.0.1 for a local server.");
  const client = new OpenAI({ apiKey: providerKey(), baseURL });
  return completeChat(
    client,
    llamaModel(),
    chatMessages(systemPrompt, userMessage, context, conversationHistory),
    tools,
    fast
  );
}

async function generateGoogleResponseWithModel(
  systemPrompt: string,
  userMessage: string,
  context: string,
  tools: Tool[] | undefined,
  modelName: string,
  conversationHistory?: Message[],
  fast = false
): Promise<{ response: string; toolCalls?: ToolCall[] }> {
  const genAI = new GoogleGenerativeAI(providerKey());
  
  // Convert OpenAI-style tools to Gemini function declarations
  const functionDeclarations = tools?.map((tool) => ({
    name: tool.function.name,
    description: tool.function.description,
    parameters: {
      type: "object" as const,
      properties: (tool.function.parameters.properties as Record<string, unknown>) || {},
      required: (tool.function.parameters.required as string[]) || [],
    },
  }));

  const modelConfig: { model: string; tools?: unknown[] } = {
    model: modelName,
  };

  if (functionDeclarations && functionDeclarations.length > 0) {
    modelConfig.tools = [{ functionDeclarations }];
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const model = genAI.getGenerativeModel(modelConfig as any);

  // Build prompt with conversation history
  const promptParts = [systemPrompt, "", "Context from knowledge base:", context, ""];

  if (conversationHistory && conversationHistory.length > 0) {
    promptParts.push("Conversation history:");
    conversationHistory.forEach((msg) => {
      promptParts.push(`${msg.role === "user" ? "User" : "Assistant"}: ${msg.content}`);
    });
    promptParts.push("");
  }

  promptParts.push(`User question: ${userMessage}`, "", "Response (keep it concise and conversational for voice):");

  const prompt = promptParts.join("\n");

  const result = await model.generateContent({
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: fast ? { maxOutputTokens: 120, temperature: 0.4 } : undefined,
  });
  const response = result.response;

  // Check for function calls
  const functionCalls = response.functionCalls();
  const toolCalls: ToolCall[] = [];

  if (functionCalls && functionCalls.length > 0) {
    functionCalls.forEach((call) => {
      toolCalls.push({
        id: "call_" + Date.now() + "_" + Math.random().toString(36).substr(2, 9),
        type: "function",
        function: {
          name: call.name,
          arguments: JSON.stringify(call.args),
        },
      });
    });
  }

  return {
    response: response.text(),
    toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
  };
}

async function generateGoogleResponse(
  systemPrompt: string,
  userMessage: string,
  context: string,
  tools?: Tool[],
  conversationHistory?: Message[],
  fast = false
): Promise<{ response: string; toolCalls?: ToolCall[] }> {
  const modelName = getGoogleModel();
  return generateGoogleResponseWithModel(systemPrompt, userMessage, context, tools, modelName, conversationHistory, fast);
}
