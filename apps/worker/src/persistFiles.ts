import { eq, and, inArray } from "drizzle-orm";
import { db, files } from "@repo/db";
import type { TraversedFile } from "./traverseFiles.js";

export interface PersistStats {
  new: number;
  changed: number;
  unchanged: number;
  deleted: number;
  newFileIds: string[];
  changedFileIds: string[];
  fileIdsByPath: Map<string, string>;
}

const CHUNK_SIZE = 500;

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export async function persistFiles(
  repoId: string,
  traversed: TraversedFile[]
): Promise<PersistStats> {
  const existing = await db
    .select({ id: files.id, path: files.path, contentHash: files.contentHash })
    .from(files)
    .where(eq(files.repoId, repoId));

  const existingByPath = new Map(existing.map((e) => [e.path, e]));
  const traversedPaths = new Set(traversed.map((t) => t.path));

  const toInsert: TraversedFile[] = [];
  const toReinsert: TraversedFile[] = [];
  const toDeleteIds: string[] = [];

  for (const t of traversed) {
    const prev = existingByPath.get(t.path);
    if (!prev) {
      toInsert.push(t);
    } else if (prev.contentHash !== t.hash) {
      toReinsert.push(t);
      toDeleteIds.push(prev.id);
    }
  }

  for (const e of existing) {
    if (!traversedPaths.has(e.path)) {
      toDeleteIds.push(e.id);
    }
  }

  // Deletes + changed-file deletes happen first (cascades wipe symbols/chunks)
  if (toDeleteIds.length > 0) {
    for (const batch of chunk(toDeleteIds, CHUNK_SIZE)) {
      await db.delete(files).where(inArray(files.id, batch));
    }
  }

    // Insert new files
  const newFileIds: string[] = [];
  const fileIdsByPath = new Map<string, string>();
  for (const batch of chunk(toInsert, CHUNK_SIZE)) {
    const rows = await db
      .insert(files)
      .values(
        batch.map((f) => ({
          repoId,
          path: f.path,
          language: f.language,
          contentHash: f.hash,
        }))
      )
      .returning({ id: files.id });
    for (let i = 0; i < batch.length; i++) {
      const id = rows[i]!.id;
      newFileIds.push(id);
      fileIdsByPath.set(batch[i]!.path, id);
    }
  }

  // Insert changed files (as fresh rows — their old rows were deleted above)
  const changedFileIds: string[] = [];
  for (const batch of chunk(toReinsert, CHUNK_SIZE)) {
    const rows = await db
      .insert(files)
      .values(
        batch.map((f) => ({
          repoId,
          path: f.path,
          language: f.language,
          contentHash: f.hash,
        }))
      )
      .returning({ id: files.id });
    for (let i = 0; i < batch.length; i++) {
      const id = rows[i]!.id;
      changedFileIds.push(id);
      fileIdsByPath.set(batch[i]!.path, id);
    }
  }

  const unchanged = traversed.length - toInsert.length - toReinsert.length;
  const deleted = existing.length - toReinsert.length - unchanged;

  return {
    new: toInsert.length,
    changed: toReinsert.length,
    unchanged,
    deleted,
    newFileIds,
    changedFileIds,
    fileIdsByPath,
  };
}