import type { ExtractedSymbol } from "./parseFile.js";

const MAX_LINES_PER_CHUNK = 300;
const OVERLAP_LINES = 30;

export interface Chunk {
  chunkIndex: number;
  startLine: number;
  endLine: number;
  content: string;
  contextualText: string;
  symbol: ExtractedSymbol;
}

function buildHeader(
  filePath: string,
  symbol: ExtractedSymbol,
  partInfo: string
): string {
  const lines = [
    `# File: ${filePath}`,
    `# Kind: ${symbol.kind}`,
  ];
  if (symbol.scope.length > 0) {
    lines.push(`# Scope: ${symbol.scope.join(" > ")}`);
  }
  lines.push(`# Signature: ${symbol.signature}`);
  if (partInfo) lines.push(`# ${partInfo}`);
  return lines.join("\n");
}

function sliceLines(lines: string[], start: number, end: number): string {
  return lines.slice(start - 1, end).join("\n");
}

export function chunkSymbols(
  filePath: string,
  content: string,
  symbols: ExtractedSymbol[]
): Chunk[] {
  const lines = content.split("\n");
  const chunks: Chunk[] = [];
  let chunkIndex = 0;

  for (const symbol of symbols) {
    const rawLen = symbol.endLine - symbol.startLine + 1;
    if (rawLen <= 0) continue;

    // Fits in one chunk
    if (rawLen <= MAX_LINES_PER_CHUNK) {
      const text = sliceLines(lines, symbol.startLine, symbol.endLine);
      const header = buildHeader(filePath, symbol, "");
      chunks.push({
        chunkIndex: chunkIndex++,
        startLine: symbol.startLine,
        endLine: symbol.endLine,
        content: text,
        contextualText: `${header}\n\n${text}`,
        symbol,
      });
      continue;
    }

    // Oversized — split into overlapping windows
    const windows: Array<[number, number]> = [];
    let cursor = symbol.startLine;
    while (cursor <= symbol.endLine) {
      const end = Math.min(cursor + MAX_LINES_PER_CHUNK - 1, symbol.endLine);
      windows.push([cursor, end]);
      if (end === symbol.endLine) break;
      cursor = end - OVERLAP_LINES + 1;
    }

    for (let w = 0; w < windows.length; w++) {
      const [ws, we] = windows[w]!;
      const text = sliceLines(lines, ws, we);
      const partInfo = `Part: ${w + 1}/${windows.length} of "${symbol.name}"`;
      const header = buildHeader(filePath, symbol, partInfo);
      chunks.push({
        chunkIndex: chunkIndex++,
        startLine: ws,
        endLine: we,
        content: text,
        contextualText: `${header}\n\n${text}`,
        symbol,
      });
    }
  }

  return chunks;
}