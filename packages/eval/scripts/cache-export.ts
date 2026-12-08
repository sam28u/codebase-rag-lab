import "../src/bootstrap.js";
import "../src/env.js";
import { writeFile, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Redis } from "ioredis";

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(__dirname, "..", "fixtures");
const SEED_PATH = join(FIXTURES_DIR, "seed-cache.json");

async function main() {
  const url = process.env.REDIS_URL;
  if (!url) throw new Error("REDIS_URL is not set");

  const redis = new Redis(url);
  const keys = await redis.keys("eval:qembed:*");

  if (keys.length === 0) {
    console.error("No eval cache entries found. Run the eval first.");
    await redis.quit();
    process.exit(1);
  }

  const out: Record<string, string> = {};
  for (const k of keys) {
    const v = await redis.get(k);
    if (v) out[k] = v;
  }

  await mkdir(FIXTURES_DIR, { recursive: true });
  await writeFile(SEED_PATH, JSON.stringify(out, null, 2));

  const sizeKb = (Buffer.byteLength(JSON.stringify(out)) / 1024).toFixed(1);
  console.log(`Exported ${keys.length} cache entries (${sizeKb} KB) to ${SEED_PATH}`);

  await redis.quit();
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});