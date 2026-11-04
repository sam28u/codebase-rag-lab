import { chunkSymbols } from "../src/chunkSymbols.js";

const sample = `export function add(a: number, b: number): number {
  return a + b;
}

export class Calculator {
  multiply(a: number, b: number): number {
    return a * b;
  }
}`;

const symbols = [
  { name: "add", kind: "function" as const, scope: [] as string[], signature: "export function add(a: number, b: number): number {", startLine: 1, endLine: 3 },
  { name: "Calculator", kind: "class" as const, scope: [] as string[], signature: "export class Calculator {", startLine: 5, endLine: 9 },
  { name: "multiply", kind: "method" as const, scope: ["Calculator"], signature: "multiply(a: number, b: number): number {", startLine: 6, endLine: 8 },
];

const chunks = chunkSymbols("src/lib/calc.ts", sample, symbols);

console.log(`Generated ${chunks.length} chunks.\n`);
for (const c of chunks) {
  console.log(`--- chunk ${c.chunkIndex} (lines ${c.startLine}-${c.endLine}) ---`);
  console.log(c.contextualText);
  console.log();
}