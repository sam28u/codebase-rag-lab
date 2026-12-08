import { Worker, type Job } from "bullmq";
import { eq } from "drizzle-orm";
import { rm } from "node:fs/promises";
import { db, repos, jobs } from "@repo/db";
import { TraceContext } from "@repo/core";
import { connection, INDEX_QUEUE } from "./queues.js";
import { cloneRepo } from "./cloneRepo.js";
import { traverseFiles } from "./traverseFiles.js";
import { persistFiles } from "./persistFiles.js";
import { parseFile } from "./parseFile.js";
import { persistSymbols } from "./persistSymbols.js";
import { chunkSymbols } from "./chunkSymbols.js";
import { persistChunks } from "./persistChunks.js";
import { embedChunks } from "./embedChunks.js";

type IndexJob = { repoId: string };

const processor = async (job: Job<IndexJob>) => {
  const { repoId } = job.data;
  const trace = new TraceContext({ jobId: job.id! });

  // 1. Mark job as running
  await db.update(jobs).set({ status: "running" }).where(eq(jobs.id, job.id!));

  try {
    const [repo] = await db.select().from(repos).where(eq(repos.id, repoId));
    if (!repo) throw new Error(`Repo ${repoId} not found`);

    await db
      .update(repos)
      .set({ status: "indexing" })
      .where(eq(repos.id, repoId));
    await job.updateProgress(5);

    trace.startStage("clone");
    const dir = await cloneRepo(repo.owner, repo.name);
    trace.endStage();
    await job.updateProgress(30);

    trace.startStage("traverse");
    const result = await traverseFiles(dir);
    trace.endStage({
      count: result.files.length,
      skipped: result.skipped,
      hitCap: result.hitFileCap,
    });
    await job.updateProgress(50);

    trace.startStage("persist");
    const stats = await persistFiles(repoId, result.files);
    trace.endStage({
      new: stats.new,
      changed: stats.changed,
      unchanged: stats.unchanged,
      deleted: stats.deleted,
    });
    await job.updateProgress(60);

    trace.startStage("parse_symbols");
    const filesToProcess = result.files.filter((f) =>
      stats.fileIdsByPath.has(f.path),
    );
    let totalSymbols = 0;
    let totalChunks = 0;
    let parseErrors = 0;
    const allPersistedChunks: Array<{ id: string; contextualText: string }> =
      [];

    for (let i = 0; i < filesToProcess.length; i++) {
      const file = filesToProcess[i]!;
      const fileId = stats.fileIdsByPath.get(file.path)!;
      try {
        const extracted = await parseFile(
          file.path,
          file.language,
          file.content,
        );
        const persistedSymbols = await persistSymbols(fileId, extracted);
        totalSymbols += extracted.length;

        const chunks = chunkSymbols(file.path, file.content, extracted);
        const persistedChunks = await persistChunks(
          repoId,
          fileId,
          chunks,
          persistedSymbols,
        );
        totalChunks += chunks.length;
        allPersistedChunks.push(...persistedChunks);
      } catch (e) {
        parseErrors++;
        console.error(
          `[worker] parse failed for ${file.path}: ${(e as Error).message}`,
        );
      }
      await job.updateProgress(
        60 + Math.floor(((i + 1) / filesToProcess.length) * 20),
      );
    }

    trace.endStage({
      parsed: filesToProcess.length,
      symbols: totalSymbols,
      chunks: totalChunks,
      errors: parseErrors,
    });
    await job.updateProgress(80);

    trace.startStage("embed");
    const embeddedCount = await embedChunks(allPersistedChunks);
    trace.endStage({ embedded: embeddedCount });
    await job.updateProgress(95);

    console.log(
      `[worker] ${repo.owner}/${repo.name}: ${result.files.length} files | ` +
        `new=${stats.new} changed=${stats.changed} unchanged=${stats.unchanged} deleted=${stats.deleted} | ` +
        `parsed=${filesToProcess.length} symbols=${totalSymbols} chunks=${totalChunks} embedded=${embeddedCount}` +
        (parseErrors > 0 ? ` errors=${parseErrors}` : "") +
        (result.hitFileCap ? " [HIT 5000-FILE CAP]" : ""),
    );

    await rm(dir, { recursive: true, force: true });

    await db
      .update(repos)
      .set({ status: "ready", indexedAt: new Date() })
      .where(eq(repos.id, repoId));

    await trace.flush();

    // 2. Mark job as done
    await db.update(jobs).set({ status: "done" }).where(eq(jobs.id, job.id!));

    return {
      repoId,
      new: stats.new,
      changed: stats.changed,
      unchanged: stats.unchanged,
      deleted: stats.deleted,
      symbolCount: totalSymbols,
      chunkCount: totalChunks,
      embeddedCount,
      parseErrors,
    };
  } catch (err) {
    // 3. Catch ANY error, mark job failed, and save the exact reason
    await db
      .update(jobs)
      .set({
        status: "failed",
        error: (err as Error).message,
      })
      .where(eq(jobs.id, job.id!));

    // Also mark the repo as failed so the UI isn't stuck on "indexing"
    await db
      .update(repos)
      .set({ status: "failed" })
      .where(eq(repos.id, repoId));

    // Re-throw so BullMQ registers the failure and logs it
    throw err;
  }
};

const worker = new Worker<IndexJob>(INDEX_QUEUE, processor, {
  connection,
  concurrency: 2,
});

worker.on("completed", (job) => console.log(`[worker] done ${job.id}`));
worker.on("failed", (job, err) =>
  console.error(`[worker] failed ${job?.id}: ${err.message}`),
);

console.log("[worker] listening on:", INDEX_QUEUE);

process.on("SIGTERM", async () => {
  await worker.close();
  process.exit(0);
});
