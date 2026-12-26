import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import type { LanguageModel } from "ai";

export type ModelConfig = {
  provider: string;
  modelId: string;
  model: LanguageModel;
};

export function getPrimaryModel(): ModelConfig {
  const provider = (process.env.MODEL_PROVIDER || "google").toLowerCase();
  const modelId = process.env.MODEL_ID || "gemini-3.5-flash-lite";

  if (provider === "groq") {
    const groq = createGroq({
      apiKey: process.env.GROQ_API_KEY || process.env.MODEL_API_KEY,
    });
    return { provider: "groq", modelId, model: groq(modelId) };
  }

  const google = createGoogleGenerativeAI({
    apiKey: process.env.MODEL_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY,
  });
  return { provider: "google", modelId, model: google(modelId) };
}

export function getFallbackModel(): ModelConfig | null {
  const primaryProvider = (process.env.MODEL_PROVIDER || "google").toLowerCase();
  if (primaryProvider === "groq") {
    const key = process.env.MODEL_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    if (!key) return null;
    const google = createGoogleGenerativeAI({ apiKey: key });
    const modelId = "gemini-3.5-flash-lite";
    return { provider: "google", modelId, model: google(modelId) };
  }

  const groqKey = process.env.GROQ_API_KEY;
  if (!groqKey) return null;
  const groq = createGroq({ apiKey: groqKey });
  const modelId = process.env.GROQ_MODEL_ID || "llama-3.3-70b-versatile";
  return { provider: "groq", modelId, model: groq(modelId) };
}
