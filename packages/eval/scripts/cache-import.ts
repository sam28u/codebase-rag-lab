import "../src/bootstrap.js";
import "../src/env.js";
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Redis } from "ioredis";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SEED_PATH = join(__dirname, "..", "fixtures", "seed-cache.json");
const TTL_SECONDS = 7 * 24 * 60 * 60;

async function main() {
  const url = process.env.REDIS_URL;
  if (!url) throw new Error("REDIS_URL is not set");

  const raw = await readFile(SEED_PATH, "utf-8");
  const data = JSON.parse(raw) as Record<string, string>;
  const entries = Object.entries(data);

  if (entries.length === 0) {
    console.error("Seed cache is empty");
    process.exit(1);
  }

  const redis = new Redis(url);
  for (const [k, v] of entries) {
    await redis.set(k, v, "EX", TTL_SECONDS);
  }
  console.log(`Imported ${entries.length} cache entries from ${SEED_PATH}`);

  await redis.quit();
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});