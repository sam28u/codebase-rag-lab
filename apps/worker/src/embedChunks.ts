import { sql } from "drizzle-orm";
import { db, chunkEmbeddings } from "@repo/db";
import { VoyageAIClient, VoyageAIError } from "voyageai";
import type { PersistedChunk } from "./persistChunks.js";

const MODEL = "voyage-code-3";
const EXPECTED_DIM = 1024;

// Free tier without payment method: 3 RPM / 10K TPM
// Stay comfortably under 10K to leave room for token-estimation error
const MAX_TOKENS_PER_BATCH = 8_500;
const MIN_MS_BETWEEN_REQUESTS = 21_000; // 3 RPM = ~20s; 21s safety margin
const MAX_RETRIES = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// Rough token estimate: ~4 chars per token. Good enough for batching decisions.
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function batchByTokens(
  chunks: PersistedChunk[],
  maxTokens: number
): PersistedChunk[][] {
  const batches: PersistedChunk[][] = [];
  let current: PersistedChunk[] = [];
  let currentTokens = 0;

  for (const c of chunks) {
    const est = estimateTokens(c.contextualText);
    if (currentTokens + est > maxTokens && current.length > 0) {
      batches.push(current);
      current = [];
      currentTokens = 0;
    }
    current.push(c);
    currentTokens += est;
  }

  if (current.length > 0) batches.push(current);
  return batches;
}

export async function embedChunks(chunks: PersistedChunk[]): Promise<number> {
  if (chunks.length === 0) return 0;

  const apiKey = process.env.VOYAGE_API_KEY;
  if (!apiKey) throw new Error("VOYAGE_API_KEY is not set");

  const client = new VoyageAIClient({ apiKey });
  const batches = batchByTokens(chunks, MAX_TOKENS_PER_BATCH);

  console.log(
    `[embed] ${chunks.length} chunks -> ${batches.length} batches ` +
      `(max ${MAX_TOKENS_PER_BATCH} tokens each, ~${MIN_MS_BETWEEN_REQUESTS / 1000}s between calls)`
  );

  let embedded = 0;
  let lastRequestAt = 0;

  for (let b = 0; b < batches.length; b++) {
    const batch = batches[b]!;
    const batchTokens = batch.reduce(
      (sum, c) => sum + estimateTokens(c.contextualText),
      0
    );

    // Rate limit: ensure at least MIN_MS_BETWEEN_REQUESTS since the last call
    const elapsed = Date.now() - lastRequestAt;
    if (lastRequestAt > 0 && elapsed < MIN_MS_BETWEEN_REQUESTS) {
      const wait = MIN_MS_BETWEEN_REQUESTS - elapsed;
      console.log(`[embed] rate limit — sleeping ${Math.ceil(wait / 1000)}s`);
      await sleep(wait);
    }

    let attempt = 0;
    let success = false;

    while (attempt <= MAX_RETRIES && !success) {
      try {
        lastRequestAt = Date.now();
        const response = await client.embed({
          input: batch.map((c) => c.contextualText),
          model: MODEL,
          inputType: "document",
        });

        if (!response.data || response.data.length !== batch.length) {
          throw new Error(
            `Voyage returned ${response.data?.length ?? 0} embeddings for ${batch.length} inputs`
          );
        }

        const rows = batch.map((c, i) => {
          const embedding = response.data![i]!.embedding;
          if (!embedding || embedding.length !== EXPECTED_DIM) {
            throw new Error(
              `Expected ${EXPECTED_DIM}-dim embedding for chunk ${c.id}, got ${embedding?.length ?? 0}`
            );
          }
          return { chunkId: c.id, modelName: MODEL, embedding };
        });

        await db
          .insert(chunkEmbeddings)
          .values(rows)
          .onConflictDoUpdate({
            target: chunkEmbeddings.chunkId,
            set: {
              embedding: sql`excluded.embedding`,
              modelName: sql`excluded.model_name`,
            },
          });

        embedded += batch.length;
        console.log(
          `[embed] batch ${b + 1}/${batches.length} done ` +
            `(${batch.length} chunks, ~${batchTokens} tokens)`
        );
        success = true;
      } catch (err) {
        const is429 = err instanceof VoyageAIError && err.statusCode === 429;
        if (is429 && attempt < MAX_RETRIES) {
          const backoff = 30_000 * Math.pow(2, attempt); // 30s, 60s, 120s
          console.warn(
            `[embed] 429 on batch ${b + 1}/${batches.length} — ` +
              `retry ${attempt + 1}/${MAX_RETRIES} in ${backoff / 1000}s`
          );
          await sleep(backoff);
          attempt++;
          continue;
        }
        if (err instanceof VoyageAIError) {
          throw new Error(
            `Voyage embed failed at batch ${b + 1}/${batches.length}: ` +
              `HTTP ${err.statusCode} ${err.message}`
          );
        }
        throw err;
      }
    }
  }

  return embedded;
}