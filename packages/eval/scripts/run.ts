import "../src/bootstrap.js";
import "../src/env.js";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";
import { db, repos } from "@repo/db";
import { eq } from "drizzle-orm";
import { embedQuery, vectorSearch, lexicalSearch, fuse, type FusedHit } from "@repo/core";
import {
  cachedEmbedQuery,
  getCacheStats,
  resetCacheStats,
  closeCache,
} from "../src/cachedEmbed.js";
import type { GoldenSet, GoldenQuestion, GroundTruth } from "../src/types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const GOLDENS_DIR = join(__dirname, "..", "goldens");
const RESULTS_DIR = join(__dirname, "..", "results");

const K_FETCH = 20;
const K_SCORE = 10;
const BATCH_SLEEP_MS = 21_000;

interface Args {
  repo: string;
  noCache: boolean;
  limit: number | null;
}

function parseArgs(): Args {
  const args = process.argv.slice(2);
  let repo = "";
  let noCache = false;
  let limit: number | null = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--repo") repo = args[++i]!;
    else if (args[i] === "--no-cache") noCache = true;
    else if (args[i] === "--limit") limit = parseInt(args[++i]!, 10);
  }
  if (!repo) {
    console.error(
      "Usage: pnpm --filter @repo/eval run --repo vercel/commerce [--no-cache] [--limit N]"
    );
    process.exit(1);
  }
  return { repo, noCache, limit };
}

function chunkMatchesGroundTruth(hit: FusedHit, gt: GroundTruth): boolean {
  if (hit.filePath !== gt.filePath) return false;
  if (gt.mode === "file") return true;
  if (gt.mode === "lines") {
    const s = hit.startLine;
    const e = hit.endLine;
    const gs = gt.lineStart!;
    const ge = gt.lineEnd!;
    return Math.max(s, gs) <= Math.min(e, ge);
  }
  if (gt.mode === "symbol") return hit.symbolName === gt.symbolName;
  return false;
}

interface QuestionResult {
  id: string;
  category: string;
  question: string;
  answerable: boolean;
  retrievedCount: number;
  firstRelevantRank: number;
  recallAt10: number;
  recallAt5: number;
  reciprocalRank: number;
  latencyMs: number;
  usedCache: boolean;
  topHits: Array<{
    filePath: string;
    symbolName: string | null;
    startLine: number;
    vectorRank: number | null;
    lexicalRank: number | null;
  }>;
  returnedResults: boolean;
}

function scoreQuestion(
  q: GoldenQuestion,
  hits: FusedHit[],
  latencyMs: number,
  usedCache: boolean
): QuestionResult {
  const topHits = hits.slice(0, 3).map((h) => ({
    filePath: h.filePath,
    symbolName: h.symbolName,
    startLine: h.startLine,
    vectorRank: h.vectorRank,
    lexicalRank: h.lexicalRank,
  }));

  if (!q.answerable) {
    return {
      id: q.id,
      category: q.category,
      question: q.question,
      answerable: false,
      retrievedCount: hits.length,
      firstRelevantRank: -1,
      recallAt10: 0,
      recallAt5: 0,
      reciprocalRank: 0,
      latencyMs,
      usedCache,
      topHits,
      returnedResults: hits.length > 0,
    };
  }

  const gt = q.groundTruth!;
  let firstRelevantRank = -1;
  for (let i = 0; i < hits.length; i++) {
    if (chunkMatchesGroundTruth(hits[i]!, gt)) {
      firstRelevantRank = i;
      break;
    }
  }

  return {
    id: q.id,
    category: q.category,
    question: q.question,
    answerable: true,
    retrievedCount: hits.length,
    firstRelevantRank,
    recallAt10: firstRelevantRank >= 0 && firstRelevantRank < 10 ? 1 : 0,
    recallAt5: firstRelevantRank >= 0 && firstRelevantRank < 5 ? 1 : 0,
    reciprocalRank: firstRelevantRank >= 0 ? 1 / (firstRelevantRank + 1) : 0,
    latencyMs,
    usedCache,
    topHits,
    returnedResults: hits.length > 0,
  };
}

interface Summary {
  totalQuestions: number;
  answerable: number;
  unanswerable: number;
  recallAt5: number;
  recallAt10: number;
  mrr: number;
  abstentionRate: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  byCategory: Record<string, { n: number; recallAt10: number; mrr: number }>;
  cacheStats: { hits: number; misses: number };
  runStartedAt: string;
  runDurationMs: number;
}

function summarize(
  results: QuestionResult[],
  cacheStats: { hits: number; misses: number },
  runStartedAt: string,
  runDurationMs: number
): Summary {
  const answerable = results.filter((r) => r.answerable);
  const unanswerable = results.filter((r) => !r.answerable);

  const recallAt5 = answerable.reduce((s, r) => s + r.recallAt5, 0) / answerable.length;
  const recallAt10 = answerable.reduce((s, r) => s + r.recallAt10, 0) / answerable.length;
  const mrr = answerable.reduce((s, r) => s + r.reciprocalRank, 0) / answerable.length;
  const abstentionRate =
    unanswerable.length > 0
      ? unanswerable.filter((r) => !r.returnedResults).length / unanswerable.length
      : 0;

  const latencies = results.map((r) => r.latencyMs).sort((a, b) => a - b);
  const p50 = latencies[Math.floor(latencies.length * 0.5)] ?? 0;
  const p95 = latencies[Math.floor(latencies.length * 0.95)] ?? 0;

  const byCategory: Record<string, { n: number; recallAt10: number; mrr: number }> = {};
  for (const r of answerable) {
    if (!byCategory[r.category]) {
      byCategory[r.category] = { n: 0, recallAt10: 0, mrr: 0 };
    }
    byCategory[r.category]!.n++;
    byCategory[r.category]!.recallAt10 += r.recallAt10;
    byCategory[r.category]!.mrr += r.reciprocalRank;
  }
  for (const cat of Object.keys(byCategory)) {
    byCategory[cat]!.recallAt10 /= byCategory[cat]!.n;
    byCategory[cat]!.mrr /= byCategory[cat]!.n;
  }

  return {
    totalQuestions: results.length,
    answerable: answerable.length,
    unanswerable: unanswerable.length,
    recallAt5,
    recallAt10,
    mrr,
    abstentionRate,
    p50LatencyMs: p50,
    p95LatencyMs: p95,
    byCategory,
    cacheStats,
    runStartedAt,
    runDurationMs,
  };
}

function getGitSha(): string {
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf-8" }).trim();
  } catch {
    return "unknown";
  }
}

async function main() {
  const args = parseArgs();
  const [owner, name] = args.repo.split("/");
  if (!owner || !name) {
    console.error("--repo must be in owner/name format");
    process.exit(1);
  }

  const goldenPath = join(GOLDENS_DIR, `${args.repo.replace("/", "-")}.json`);
  const raw = await readFile(goldenPath, "utf-8");
  const golden = JSON.parse(raw) as GoldenSet;

  const [repo] = await db.select().from(repos).where(eq(repos.name, name));
  if (!repo) {
    console.error(`repo ${args.repo} not indexed`);
    process.exit(1);
  }

  const questions = args.limit
    ? golden.questions.slice(0, args.limit)
    : golden.questions;

  console.log(`\n🔬 Running eval on ${args.repo}`);
  console.log(`   ${questions.length} questions, cache: ${args.noCache ? "OFF" : "ON"}\n`);

  resetCacheStats();
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const results: QuestionResult[] = [];

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i]!;
    process.stdout.write(`[${(i + 1).toString().padStart(2)}/${questions.length}] ${q.id} `);

    const qStart = Date.now();
    let hits: FusedHit[] = [];
    let latencyMs = 0;
    let usedCache = false;

    try {
      let queryVec: number[];
      if (args.noCache) {
        queryVec = await embedQuery(q.question);
      } else {
        const r = await cachedEmbedQuery(q.question);
        queryVec = r.vector;
        usedCache = r.fromCache;
      }

      const [vecHits, lexHits] = await Promise.all([
        vectorSearch(repo.id, queryVec, K_FETCH),
        lexicalSearch(repo.id, q.question, K_FETCH),
      ]);
      hits = fuse(vecHits, lexHits, K_SCORE);
      latencyMs = Date.now() - qStart;
    } catch (e) {
      console.error(`\n   ✗ ${(e as Error).message}`);
      latencyMs = Date.now() - qStart;
    }

    const result = scoreQuestion(q, hits, latencyMs, usedCache);
    results.push(result);

    const status = q.answerable
      ? result.firstRelevantRank >= 0
        ? `✅ rank ${result.firstRelevantRank + 1}`
        : `❌ not in top ${K_SCORE}`
      : result.returnedResults
        ? `⚠️  returned ${result.retrievedCount}`
        : `✅ abstained`;

    const cacheTag = usedCache ? " [cache]" : "";
    console.log(`${status} (${latencyMs}ms)${cacheTag}`);

    // Rate limit: sleep only if we actually made a Voyage API call this iteration
    if (i < questions.length - 1 && !usedCache) {
      await new Promise((r) => setTimeout(r, BATCH_SLEEP_MS));
    }
  }

  const runDurationMs = Date.now() - t0;
  const cacheStats = getCacheStats();
  const summary = summarize(results, cacheStats, startedAt, runDurationMs);

  await mkdir(RESULTS_DIR, { recursive: true });
  const sha = getGitSha();
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const outPath = join(RESULTS_DIR, `${sha}-${ts}.json`);
  await writeFile(
    outPath,
    JSON.stringify(
      { goldenVersion: golden.version, repo: args.repo, summary, results },
      null,
      2
    )
  );

  console.log(`\n${"=".repeat(60)}`);
  console.log(`RESULTS — ${args.repo}`);
  console.log(`${"=".repeat(60)}\n`);
  console.log(
    `Questions:        ${summary.totalQuestions} (${summary.answerable} answerable, ${summary.unanswerable} unanswerable)`
  );
  console.log(`Recall@5:         ${(summary.recallAt5 * 100).toFixed(1)}%`);
  console.log(`Recall@10:        ${(summary.recallAt10 * 100).toFixed(1)}%`);
  console.log(`MRR:              ${summary.mrr.toFixed(3)}`);
  console.log(`Abstention rate:  ${(summary.abstentionRate * 100).toFixed(1)}%`);
  console.log(`Latency p50:      ${summary.p50LatencyMs}ms`);
  console.log(`Latency p95:      ${summary.p95LatencyMs}ms`);
  console.log(`Cache:            ${cacheStats.hits} hits / ${cacheStats.misses} misses`);
  console.log(`Duration:         ${(runDurationMs / 1000).toFixed(1)}s\n`);

  console.log("By category (answerable only):");
  for (const [cat, m] of Object.entries(summary.byCategory)) {
    console.log(
      `  ${cat.padEnd(14)} n=${String(m.n).padEnd(3)} recall@10=${(m.recallAt10 * 100).toFixed(1)}%  mrr=${m.mrr.toFixed(3)}`
    );
  }

  console.log(`\nResults written to: ${outPath}\n`);

  await closeCache();
  process.exit(0);
}

main().catch(async (e) => {
  console.error(e);
  await closeCache();
  process.exit(1);
});