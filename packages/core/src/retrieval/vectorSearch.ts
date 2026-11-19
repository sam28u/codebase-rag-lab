import { sql, eq } from "drizzle-orm";
import { db, codeChunks, chunkEmbeddings, files, symbols } from "@repo/db";

export interface VectorSearchHit {
  chunkId: string;
  filePath: string;
  startLine: number;
  endLine: number;
  symbolName: string | null;
  symbolKind: string | null;
  content: string;
  contextualText: string;
  similarity: number;
}

const EXPECTED_DIM = 1024;

export async function vectorSearch(
  repoId: string,
  queryVector: number[],
  k: number = 10
): Promise<VectorSearchHit[]> {
  if (queryVector.length !== EXPECTED_DIM) {
    throw new Error(
      `Expected ${EXPECTED_DIM}-dim query vector, got ${queryVector.length}`
    );
  }

  // pgvector's `<=>` returns cosine distance in [0, 2]:
  //   0 = identical direction, 1 = orthogonal, 2 = opposite
  // We convert to similarity = 1 - distance for readability (higher = more similar).
  const vectorLiteral = `[${queryVector.join(",")}]`;
  const distanceExpr = sql<number>`${chunkEmbeddings.embedding} <=> ${vectorLiteral}::vector`;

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
      distance: distanceExpr,
    })
    .from(chunkEmbeddings)
    .innerJoin(codeChunks, eq(codeChunks.id, chunkEmbeddings.chunkId))
    .innerJoin(files, eq(files.id, codeChunks.fileId))
    .leftJoin(symbols, eq(symbols.id, codeChunks.symbolId))
    .where(eq(codeChunks.repoId, repoId))
    .orderBy(distanceExpr)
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
    similarity: 1 - Number(r.distance),
  }));
}