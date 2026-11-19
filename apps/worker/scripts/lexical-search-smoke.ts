import { lexicalSearch } from "@repo/core";
import { db, repos } from "@repo/db";

async function main() {
  const [repo] = await db.select().from(repos).limit(1);
  if (!repo) {
    console.error("No repo indexed.");
    process.exit(1);
  }
  console.log(`Searching repo: ${repo.owner}/${repo.name}\n`);

  const queries = [
    "layout",
    "RootLayout",
    "getProducts",
    "cart",
    "ProductGridItems",
  ];

  for (const q of queries) {
    console.log(`=== Query: "${q}" ===`);
    const hits = await lexicalSearch(repo.id, q, 5);
    if (hits.length === 0) {
      console.log("  (no matches)\n");
      continue;
    }
    for (const h of hits) {
      const sym = h.symbolName ? `${h.symbolKind} ${h.symbolName}` : "(no symbol)";
      console.log(
        `  ${h.rank.toFixed(4)} | ${h.filePath}:${h.startLine}-${h.endLine} | ${sym}`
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