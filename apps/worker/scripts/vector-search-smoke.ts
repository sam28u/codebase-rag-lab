import { embedQuery, vectorSearch } from "@repo/core";
import { db, repos } from "@repo/db";

async function main() {
  const [repo] = await db.select().from(repos).limit(1);
  if (!repo) {
    console.error("No repo indexed. Submit one first.");
    process.exit(1);
  }
  console.log(`Searching repo: ${repo.owner}/${repo.name}\n`);

  const queries = [
    "where is the layout defined",
    "how does authentication work",
    "cart persistence logic",
    "fetch products from API",
  ];

  for (let i = 0; i < queries.length; i++) {
    const q = queries[i]!;

    // Rate limit: 3 RPM free tier = one call per ~20s
    if (i > 0) {
      console.log(`(sleeping 21s for rate limit)\n`);
      await new Promise((r) => setTimeout(r, 21_000));
    }

    console.log(`=== Query: "${q}" ===`);
    const vec = await embedQuery(q);
    const hits = await vectorSearch(repo.id, vec, 5);
    for (const h of hits) {
      const sym = h.symbolName
        ? `${h.symbolKind} ${h.symbolName}`
        : "(no symbol)";
      console.log(
        `  ${h.similarity.toFixed(3)} | ${h.filePath}:${h.startLine}-${h.endLine} | ${sym}`,
      );
    }
    console.log();
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
