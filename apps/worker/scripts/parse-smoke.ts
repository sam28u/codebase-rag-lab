import { parseFile } from "../src/parseFile.js";

const sample = `
export function add(a: number, b: number): number {
  return a + b;
}

export class Calculator {
  multiply(a: number, b: number): number {
    return a * b;
  }
}

interface Shape { area(): number; }
export type Point = { x: number; y: number };
export const greet = (name: string): string => \`hi \${name}\`;
`;

const symbols = await parseFile("sample.ts", "typescript", sample);
console.log(`Extracted ${symbols.length} symbols:`);
console.log(JSON.stringify(symbols, null, 2));