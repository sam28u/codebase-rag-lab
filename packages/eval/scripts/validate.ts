import "../src/bootstrap.js";
import "../src/env.js";
import { readFile, readdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { db, repos, files, symbols } from "@repo/db";
import { eq, and } from "drizzle-orm";
import type { GoldenSet, GoldenQuestion } from "../src/types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const GOLDENS_DIR = join(__dirname, "..", "goldens");

async function validateSet(filePath: string): Promise<boolean> {
  const raw = await readFile(filePath, "utf-8");
  const set = JSON.parse(raw) as GoldenSet;

  console.log(`\n📁 ${set.repo} (${set.version}, ${set.questions.length} questions)\n`);

  // 1. Basic shape
  const errors: string[] = [];
  const ids = new Set<string>();

  for (const q of set.questions) {
    if (ids.has(q.id)) errors.push(`${q.id}: duplicate id`);
    ids.add(q.id);

    if (q.answerable && !q.groundTruth) {
      errors.push(`${q.id}: answerable=true but no groundTruth`);
    }
    if (!q.answerable && q.groundTruth) {
      errors.push(`${q.id}: answerable=false but has groundTruth`);
    }
    if (q.answerable && q.groundTruth) {
      if (q.groundTruth.mode === "lines") {
        if (q.groundTruth.lineStart == null || q.groundTruth.lineEnd == null) {
          errors.push(`${q.id}: mode=lines requires lineStart + lineEnd`);
        }
      }
      if (q.groundTruth.mode === "symbol" && !q.groundTruth.symbolName) {
        errors.push(`${q.id}: mode=symbol requires symbolName`);
      }
    }
  }

  // 2. Category distribution
  const byCat = new Map<string, number>();
  for (const q of set.questions) {
    byCat.set(q.category, (byCat.get(q.category) ?? 0) + 1);
  }
  const cats = Array.from(byCat.entries())
    .map(([c, n]) => `  ${c.padEnd(14)} ${n}`)
    .join("\n");
  console.log(cats + "\n");

  // 3. Cross-check against DB — verify ground-truth files exist
  const [repo] = await db.select().from(repos).where(eq(repos.name, set.repo.split("/")[1]!));
  if (!repo) {
    errors.push(`repo "${set.repo}" not indexed — run the worker first`);
  } else {
    for (const q of set.questions) {
      if (!q.groundTruth) continue;
      const [file] = await db
        .select({ id: files.id })
        .from(files)
        .where(and(eq(files.repoId, repo.id), eq(files.path, q.groundTruth.filePath)));
      if (!file) {
        errors.push(`${q.id}: file "${q.groundTruth.filePath}" not in DB`);
        continue;
      }
      if (q.groundTruth.mode === "symbol" && q.groundTruth.symbolName) {
        const [sym] = await db
          .select({ id: symbols.id })
          .from(symbols)
          .where(and(eq(symbols.fileId, file.id), eq(symbols.name, q.groundTruth.symbolName)));
        if (!sym) {
          errors.push(`${q.id}: symbol "${q.groundTruth.symbolName}" not found in "${q.groundTruth.filePath}"`);
        }
      }
    }
  }

  if (errors.length > 0) {
    console.error(`❌ ${errors.length} error(s):\n`);
    for (const e of errors) console.error(`   - ${e}`);
    return false;
  }

  console.log(`✅ Valid\n`);
  return true;
}

async function main() {
  const files = await readdir(GOLDENS_DIR);
  const jsonFiles = files.filter((f) => f.endsWith(".json"));
  if (jsonFiles.length === 0) {
    console.log("No golden files found in packages/eval/goldens/");
    process.exit(0);
  }

  let allOk = true;
  for (const f of jsonFiles) {
    const ok = await validateSet(join(GOLDENS_DIR, f));
    if (!ok) allOk = false;
  }

  process.exit(allOk ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});