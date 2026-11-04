import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, extname } from "node:path";
import { createHash } from "node:crypto";

const SKIP_DIRS = new Set([
  "node_modules", ".git", "dist", "build", ".next",
  ".venv", "__pycache__", "vendor", "coverage",
  ".turbo", ".cache", ".pnpm-store", "out",
]);

const CODE_EXTS = new Set([".ts", ".tsx", ".js", ".jsx"]);
const MAX_FILE_SIZE = 1024 * 1024; // 1 MB
const MAX_FILES = 5000;

export interface TraversedFile {
  path: string;
  language: "typescript" | "javascript";
  content: string;
  hash: string;
}

export interface TraverseResult {
  files: TraversedFile[];
  skipped: { dirs: number; tooLarge: number; binary: number };
  hitFileCap: boolean;
}

export async function traverseFiles(rootDir: string): Promise<TraverseResult> {
  const files: TraversedFile[] = [];
  const skipped = { dirs: 0, tooLarge: 0, binary: 0 };
  let hitFileCap = false;

  async function walk(dir: string): Promise<void> {
    if (files.length >= MAX_FILES) { hitFileCap = true; return; }

    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (files.length >= MAX_FILES) { hitFileCap = true; return; }

      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith(".")) {
          skipped.dirs++;
          continue;
        }
        await walk(join(dir, entry.name));
        continue;
      }

      if (!entry.isFile()) continue;

      const ext = extname(entry.name);
      if (!CODE_EXTS.has(ext)) continue;
      if (entry.name.endsWith(".min.js") || entry.name.endsWith(".map")) continue;

      const fullPath = join(dir, entry.name);
      let size = 0;
      try { size = (await stat(fullPath)).size; } catch { continue; }
      if (size > MAX_FILE_SIZE) { skipped.tooLarge++; continue; }

      let content: string;
      try { content = await readFile(fullPath, "utf-8"); } catch { continue; }
      if (content.includes("\0")) { skipped.binary++; continue; }

      const hash = createHash("sha256").update(content).digest("hex");
      files.push({
        path: relative(rootDir, fullPath).replace(/\\/g, "/"),
        language: ext === ".ts" || ext === ".tsx" ? "typescript" : "javascript",
        content,
        hash,
      });
    }
  }

  await walk(rootDir);
  return { files, skipped, hitFileCap };
}