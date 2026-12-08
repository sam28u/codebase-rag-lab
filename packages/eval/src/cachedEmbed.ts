import { createHash } from "node:crypto";
import { Redis } from "ioredis";
import { embedQuery } from "@repo/core";

const MODEL = "voyage-code-3";
const TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

let redis: Redis | null = null;

function getRedis(): Redis {
  if (redis) return redis;
  const url = process.env.REDIS_URL;
  if (!url) throw new Error("REDIS_URL is not set");
  redis = new Redis(url);
  return redis;
}

function cacheKey(query: string): string {
  const hash = createHash("sha256").update(query).digest("hex");
  return `eval:qembed:${MODEL}:${hash}`;
}

export interface CacheStats {
  hits: number;
  misses: number;
}

const stats: CacheStats = { hits: 0, misses: 0 };

export function getCacheStats(): CacheStats {
  return { ...stats };
}

export function resetCacheStats(): void {
  stats.hits = 0;
  stats.misses = 0;
}

export interface CachedEmbedResult {
  vector: number[];
  fromCache: boolean;
}

export async function cachedEmbedQuery(query: string): Promise<CachedEmbedResult> {
  const key = cacheKey(query);
  const r = getRedis();

  const cached = await r.get(key);
  if (cached) {
    stats.hits++;
    return { vector: JSON.parse(cached) as number[], fromCache: true };
  }

  stats.misses++;
  const vector = await embedQuery(query);
  await r.set(key, JSON.stringify(vector), "EX", TTL_SECONDS);
  return { vector, fromCache: false };
}

export async function closeCache(): Promise<void> {
  if (redis) {
    await redis.quit();
    redis = null;
  }
}