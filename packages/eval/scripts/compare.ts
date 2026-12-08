import "../src/bootstrap.js";
import "../src/env.js";
import { readFile, readdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RESULTS_DIR = join(__dirname, "..", "results");
const BASELINE_PATH = join(__dirname, "..", "baselines", "v1.json");

const RECALL_DROP_THRESHOLD = 0.05; // 5 percentage points
const MRR_DROP_THRESHOLD = 0.05;

interface Summary {
  recallAt5: number;
  recallAt10: number;
  mrr: number;
  totalQuestions: number;
  answerable: number;
}

interface ResultFile {
  goldenVersion: string;
  repo: string;
  summary: Summary;
}

async function latestResultFile(): Promise<string> {
  const files = (await readdir(RESULTS_DIR)).filter((f) => f.endsWith(".json"));
  if (files.length === 0) throw new Error("No results files found. Run the eval first.");
  files.sort();
  return join(RESULTS_DIR, files[files.length - 1]!);
}

async function main() {
  const baseline = JSON.parse(await readFile(BASELINE_PATH, "utf-8")) as ResultFile;
  const latestPath = await latestResultFile();
  const current = JSON.parse(await readFile(latestPath, "utf-8")) as ResultFile;

  if (baseline.repo !== current.repo) {
    throw new Error(`Repo mismatch: baseline=${baseline.repo}, current=${current.repo}`);
  }

  console.log(`\n=== Eval comparison — ${current.repo} ===\n`);
  console.log(`Baseline: ${baseline.goldenVersion} (${baseline.summary.answerable} answerable)`);
  console.log(`Current:  ${current.goldenVersion} (${current.summary.answerable} answerable)\n`);

  const fmt = (v: number) => (v * 100).toFixed(1) + "%";
  const delta = (b: number, c: number) => {
    const d = c - b;
    const sign = d >= 0 ? "+" : "";
    return `${sign}${(d * 100).toFixed(1)}pp`;
  };

  const rows = [
    ["Recall@5", fmt(baseline.summary.recallAt5), fmt(current.summary.recallAt5), delta(baseline.summary.recallAt5, current.summary.recallAt5)],
    ["Recall@10", fmt(baseline.summary.recallAt10), fmt(current.summary.recallAt10), delta(baseline.summary.recallAt10, current.summary.recallAt10)],
    ["MRR", baseline.summary.mrr.toFixed(3), current.summary.mrr.toFixed(3), delta(baseline.summary.mrr, current.summary.mrr)],
  ];

    console.log("Metric      Baseline    Current     Δ");
  console.log("─".repeat(50));
  for (const row of rows) {
    const [name, b, c, d] = row;
    console.log(
      `${(name ?? "").padEnd(12)}${(b ?? "").padEnd(12)}${(c ?? "").padEnd(12)}${d ?? ""}`
    );
  }
  console.log("");

  const checks: Array<{ name: string; pass: boolean; detail: string }> = [];

  const recallDrop = baseline.summary.recallAt10 - current.summary.recallAt10;
  checks.push({
    name: "Recall@10 regression",
    pass: recallDrop <= RECALL_DROP_THRESHOLD,
    detail:
      recallDrop > RECALL_DROP_THRESHOLD
        ? `Dropped ${(recallDrop * 100).toFixed(1)}pp (threshold: ${(RECALL_DROP_THRESHOLD * 100).toFixed(0)}pp)`
        : `OK (dropped ${(recallDrop * 100).toFixed(1)}pp)`,
  });

  const mrrDrop = baseline.summary.mrr - current.summary.mrr;
  checks.push({
    name: "MRR regression",
    pass: mrrDrop <= MRR_DROP_THRESHOLD,
    detail:
      mrrDrop > MRR_DROP_THRESHOLD
        ? `Dropped ${mrrDrop.toFixed(3)} (threshold: ${MRR_DROP_THRESHOLD})`
        : `OK (dropped ${mrrDrop.toFixed(3)})`,
  });

  let anyFail = false;
  for (const c of checks) {
    console.log(`${c.pass ? "✅" : "❌"} ${c.name}: ${c.detail}`);
    if (!c.pass) anyFail = true;
  }

  console.log("");
  if (anyFail) {
    console.error("❌ Eval regression detected. Failing CI.\n");
    process.exit(1);
  }
  console.log("✅ No regression — CI passes.\n");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});