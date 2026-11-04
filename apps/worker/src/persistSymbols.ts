import { eq } from "drizzle-orm";
import { db, symbols } from "@repo/db";
import type { ExtractedSymbol } from "./parseFile.js";

export interface PersistedSymbol {
  id: string;
  symbol: ExtractedSymbol;
}

export async function persistSymbols(
  fileId: string,
  extracted: ExtractedSymbol[]
): Promise<PersistedSymbol[]> {
  // Idempotent: wipe any existing symbols for this file first.
  await db.delete(symbols).where(eq(symbols.fileId, fileId));

  if (extracted.length === 0) return [];

  const rows = await db
    .insert(symbols)
    .values(
      extracted.map((s) => ({
        fileId,
        name: s.name,
        kind: s.kind,
        scope: s.scope,
        signature: s.signature,
        startLine: s.startLine,
        endLine: s.endLine,
      }))
    )
    .returning({ id: symbols.id });

  return rows.map((r, i) => ({
    id: r.id,
    symbol: extracted[i]!,
  }));
}