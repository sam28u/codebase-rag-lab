import { embedQuery } from "@repo/core";

async function main() {
  const queries = [
    "where is the layout defined",
    "how does authentication work",
    "cart persistence logic",
  ];

  for (const q of queries) {
    const vec = await embedQuery(q);
    console.log(`"${q}"`);
    console.log(`  dims: ${vec.length}, first 5: [${vec.slice(0, 5).map((v) => v.toFixed(4)).join(", ")}]`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});