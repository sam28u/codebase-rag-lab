import { embedQuery, vectorSearch, lexicalSearch, fuse } from "@repo/core";
import { db, repos } from "@repo/db";

async function main() {
  const [repo] = await db.select().from(repos).limit(1);
  if (!repo) {
    console.error("No repo indexed.");
    process.exit(1);
  }
  console.log(`Repo: ${repo.owner}/${repo.name}\n`);

  const queries = [
    "where is the layout defined",
    "fetch products from API",
    "ProductGridItems",
  ];

  for (let i = 0; i < queries.length; i++) {
    const q = queries[i]!;
    if (i > 0) {
      console.log(`(sleeping 21s for rate limit)\n`);
      await new Promise((r) => setTimeout(r, 21_000));
    }
    console.log(`=== Query: "${q}" ===`);

    const vec = await embedQuery(q);
    const [vectorHits, lexicalHits] = await Promise.all([
      vectorSearch(repo.id, vec, 10),
      lexicalSearch(repo.id, q, 10),
    ]);
    const fused = fuse(vectorHits, lexicalHits, 5);

    for (const h of fused) {
      const v = h.vectorRank ?? "-";
      const l = h.lexicalRank ?? "-";
      const sym = h.symbolName ? `${h.symbolKind} ${h.symbolName}` : "(no symbol)";
      console.log(
        `  rrf=${h.rrfScore.toFixed(4)} v=${v} l=${l} | ${h.filePath}:${h.startLine} | ${sym}`
      );
    }
    console.log();
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});