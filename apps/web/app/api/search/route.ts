import { NextResponse } from "next/server";
import { z } from "zod";
import { embedQuery, vectorSearch, lexicalSearch, fuse } from "@repo/core";

const Body = z.object({
  repoId: z.string().uuid(),
  query: z.string().min(1).max(500),
  k: z.number().int().min(1).max(50).optional().default(10),
});

export async function POST(req: Request) {
  // 1. Parse + validate
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch (e) {
    return NextResponse.json(
      { error: "invalid body", detail: String(e) },
      { status: 400 }
    );
  }

  const { repoId, query, k } = body;

  // 2. Run retrieval pipeline
  try {
    const t0 = Date.now();

    const queryVec = await embedQuery(query);
    const tEmbed = Date.now() - t0;

    const tRetrievalStart = Date.now();
    const [vectorHits, lexicalHits] = await Promise.all([
      vectorSearch(repoId, queryVec, k * 2),   // over-fetch for fusion
      lexicalSearch(repoId, query, k * 2),
    ]);
    const tRetrieval = Date.now() - tRetrievalStart;

    const fused = fuse(vectorHits, lexicalHits, k);
    const tTotal = Date.now() - t0;

    return NextResponse.json({
      query,
      repoId,
      k,
      results: fused.map((h) => ({
        chunkId: h.chunkId,
        filePath: h.filePath,
        startLine: h.startLine,
        endLine: h.endLine,
        symbolName: h.symbolName,
        symbolKind: h.symbolKind,
        rrfScore: Number(h.rrfScore.toFixed(6)),
        vectorRank: h.vectorRank,
        lexicalRank: h.lexicalRank,
        vectorSimilarity: h.vectorSimilarity
          ? Number(h.vectorSimilarity.toFixed(4))
          : null,
      })),
      timings: {
        embedMs: tEmbed,
        retrievalMs: tRetrieval,
        totalMs: tTotal,
      },
    });
  } catch (e) {
    console.error("[api/search] failed:", e);
    return NextResponse.json(
      {
        error: "search failed",
        detail: e instanceof Error ? e.message : String(e),
      },
      { status: 500 }
    );
  }
}