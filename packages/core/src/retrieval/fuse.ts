import type { VectorSearchHit } from "./vectorSearch";
import type { LexicalSearchHit } from "./lexicalSearch";

export interface FusedHit {
  chunkId: string;
  filePath: string;
  startLine: number;
  endLine: number;
  symbolName: string | null;
  symbolKind: string | null;
  content: string;
  contextualText: string;
  rrfScore: number;
  vectorRank: number | null;
  lexicalRank: number | null;
  vectorSimilarity: number | null;
  lexicalScore: number | null;
}

const RRF_K = 60;

export function fuse(
  vectorHits: VectorSearchHit[],
  lexicalHits: LexicalSearchHit[],
  topK: number = 10
): FusedHit[] {
  const byChunk = new Map<string, FusedHit>();

  vectorHits.forEach((h, idx) => {
    const rank = idx + 1;
    byChunk.set(h.chunkId, {
      chunkId: h.chunkId,
      filePath: h.filePath,
      startLine: h.startLine,
      endLine: h.endLine,
      symbolName: h.symbolName,
      symbolKind: h.symbolKind,
      content: h.content,
      contextualText: h.contextualText,
      rrfScore: 1 / (RRF_K + rank),
      vectorRank: rank,
      lexicalRank: null,
      vectorSimilarity: h.similarity,
      lexicalScore: null,
    });
  });

  lexicalHits.forEach((h, idx) => {
    const rank = idx + 1;
    const existing = byChunk.get(h.chunkId);
    if (existing) {
      existing.rrfScore += 1 / (RRF_K + rank);
      existing.lexicalRank = rank;
      existing.lexicalScore = h.rank;
    } else {
      byChunk.set(h.chunkId, {
        chunkId: h.chunkId,
        filePath: h.filePath,
        startLine: h.startLine,
        endLine: h.endLine,
        symbolName: h.symbolName,
        symbolKind: h.symbolKind,
        content: h.content,
        contextualText: h.contextualText,
        rrfScore: 1 / (RRF_K + rank),
        vectorRank: null,
        lexicalRank: rank,
        vectorSimilarity: null,
        lexicalScore: h.rank,
      });
    }
  });

  return Array.from(byChunk.values())
    .sort((a, b) => b.rrfScore - a.rrfScore)
    .slice(0, topK);
}