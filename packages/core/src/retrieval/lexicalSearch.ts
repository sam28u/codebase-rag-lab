import { sql, eq } from "drizzle-orm";
import { db, codeChunks, files, symbols } from "@repo/db";

export interface LexicalSearchHit {
  chunkId: string;
  filePath: string;
  startLine: number;
  endLine: number;
  symbolName: string | null;
  symbolKind: string | null;
  content: string;
  contextualText: string;
  rank: number;
}

/** Split camelCase and PascalCase into space-separated words.
 *  MUST match the regexes used at index time (in the UPDATE SQL). */
function splitCamelCase(text: string): string {
  return text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
}

export async function lexicalSearch(
  repoId: string,
  query: string,
  k: number = 10
): Promise<LexicalSearchHit[]> {
  if (!query || query.trim().length === 0) {
    throw new Error("Query is empty");
  }

  // Query-side camelCase split MUST match the SQL-side split in the tsv column.
  const processedQuery = splitCamelCase(query);

  const rankExpr = sql<number>`ts_rank_cd(${codeChunks.tsv}, plainto_tsquery('english', ${processedQuery}), 32)`;
  const matchExpr = sql`${codeChunks.tsv} @@ plainto_tsquery('english', ${processedQuery})`;

  const rows = await db
    .select({
      chunkId: codeChunks.id,
      filePath: files.path,
      startLine: codeChunks.startLine,
      endLine: codeChunks.endLine,
      symbolName: symbols.name,
      symbolKind: symbols.kind,
      content: codeChunks.content,
      contextualText: codeChunks.contextualText,
      rank: rankExpr,
    })
    .from(codeChunks)
    .innerJoin(files, eq(files.id, codeChunks.fileId))
    .leftJoin(symbols, eq(symbols.id, codeChunks.symbolId))
    .where(sql`${eq(codeChunks.repoId, repoId)} AND ${matchExpr}`)
    .orderBy(sql`${rankExpr} DESC`)
    .limit(k);

  return rows.map((r) => ({
    chunkId: r.chunkId,
    filePath: r.filePath,
    startLine: r.startLine,
    endLine: r.endLine,
    symbolName: r.symbolName,
    symbolKind: r.symbolKind,
    content: r.content,
    contextualText: r.contextualText,
    rank: Number(r.rank),
  }));
}