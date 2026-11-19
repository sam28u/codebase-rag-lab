import { VoyageAIClient, VoyageAIError } from "voyageai";

const MODEL = "voyage-code-3";
const EXPECTED_DIM = 1024;

let client: VoyageAIClient | null = null;

function getClient(): VoyageAIClient {
  if (client) return client;
  const apiKey = process.env.VOYAGE_API_KEY;
  if (!apiKey) throw new Error("VOYAGE_API_KEY is not set");
  client = new VoyageAIClient({ apiKey });
  return client;
}

/**
 * Embed a natural-language search query using voyage-code-3.
 * Uses inputType="query" (NOT "document") — this is what makes
 * retrieval work: the model was trained with distinct prompts for
 * documents ("Represent the code for retrieval: ") and queries
 * ("Represent the search query: "). Mixing them breaks retrieval.
 */
export async function embedQuery(query: string): Promise<number[]> {
  if (!query || query.trim().length === 0) {
    throw new Error("Query is empty");
  }

  const MAX_RETRIES = 2;
  let attempt = 0;
  let lastError: unknown;

  while (attempt <= MAX_RETRIES) {
    try {
      const response = await getClient().embed({
        input: [query],
        model: MODEL,
        inputType: "query",
      });

      const vector = response.data?.[0]?.embedding;
      if (!vector || vector.length !== EXPECTED_DIM) {
        throw new Error(
          `Expected ${EXPECTED_DIM}-dim query embedding, got ${vector?.length ?? 0}`,
        );
      }
      return vector;
    } catch (err) {
      lastError = err;
      const is429 = err instanceof VoyageAIError && err.statusCode === 429;
      if (is429 && attempt < MAX_RETRIES) {
        const backoff = 20_000 * Math.pow(2.25, attempt); // 20s, 45s
        await new Promise((r) => setTimeout(r, backoff));
        attempt++;
        continue;
      }
      if (err instanceof VoyageAIError) {
        throw new Error(
          `Voyage query embed failed: HTTP ${err.statusCode} ${err.message}`,
        );
      }
      throw err;
    }
  }
  throw lastError;
}
