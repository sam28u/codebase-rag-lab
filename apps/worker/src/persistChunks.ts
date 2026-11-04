import { eq, sql } from "drizzle-orm";
import { db, codeChunks } from "@repo/db";
import type { Chunk } from "./chunkSymbols.js";
import type { PersistedSymbol } from "./persistSymbols.js";

export interface PersistedChunk {
  id: string;
  contextualText: string;
}

function symbolKey(s: { name: string; startLine: number }): string {
  return `${s.name}:${s.startLine}`;
}

export async function persistChunks(
  repoId: string,
  fileId: string,
  chunks: Chunk[],
  persistedSymbols: PersistedSymbol[]
): Promise<PersistedChunk[]> {
  await db.delete(codeChunks).where(eq(codeChunks.fileId, fileId));

  if (chunks.length === 0) return [];

  const symbolIdMap = new Map<string, string>();
  for (const ps of persistedSymbols) {
    symbolIdMap.set(symbolKey(ps.symbol), ps.id);
  }

const rows = await db
    .insert(codeChunks)
    .values(
      chunks.map((c) => ({
        repoId,
        fileId,
        symbolId: symbolIdMap.get(symbolKey(c.symbol)) ?? null,
        content: c.content,
        contextualText: c.contextualText,
        chunkIndex: c.chunkIndex,
        startLine: c.startLine,
        endLine: c.endLine,
        tsv: sql`to_tsvector('english', ${c.content})`,
      }))
    )
    .returning({ id: codeChunks.id });

  return rows.map((r, i) => ({
    id: r.id,
    contextualText: chunks[i]!.contextualText,
  }));
}