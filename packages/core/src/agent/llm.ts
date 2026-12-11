import OpenAI from "openai";

let client: OpenAI | null = null;

export function getLLM(): OpenAI {
  if (client) return client;
  
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error("GROQ_API_KEY is not set in environment variables");
  }

  // Groq is OpenAI-compatible, so we just override the baseURL
  client = new OpenAI({
    apiKey,
    baseURL: "https://api.groq.com/openai/v1",
  });
  
  return client;
}

// Groq's fast, highly capable free model
export const LLM_MODEL = "openai/gpt-oss-120b";