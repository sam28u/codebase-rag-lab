import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Parser, Language, type Node as TSNode } from "web-tree-sitter";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const PACKAGE_CANDIDATES = [
  "@repomix/tree-sitter-wasms",
  "tree-sitter-wasms",
];

function findWasmsDir(): string {
  // 1. Try require.resolve on each candidate's package.json
  for (const pkgName of PACKAGE_CANDIDATES) {
    try {
      const require = createRequire(import.meta.url);
      const pkgPath = require.resolve(`${pkgName}/package.json`);
      const pkgDir = dirname(pkgPath);
      for (const sub of ["out", ""]) {
        const dir = join(pkgDir, sub);
        if (existsSync(join(dir, "tree-sitter-typescript.wasm"))) return dir;
      }
    } catch {
      // fall through
    }
  }

  // 2. cwd-based (works for `tsx scripts/...` from apps/worker)
  for (const pkgName of PACKAGE_CANDIDATES) {
    for (const sub of ["out", ""]) {
      const dir = join(process.cwd(), "node_modules", pkgName, sub);
      if (existsSync(join(dir, "tree-sitter-typescript.wasm"))) return dir;
    }
  }

  // 3. Walk up from __dirname
  let dir = __dirname;
  for (let i = 0; i < 6; i++) {
    for (const pkgName of PACKAGE_CANDIDATES) {
      for (const sub of ["out", ""]) {
        const candidate = join(dir, "node_modules", pkgName, sub);
        if (existsSync(join(candidate, "tree-sitter-typescript.wasm"))) return candidate;
      }
    }
    dir = dirname(dir);
  }

  throw new Error(
    `Could not find tree-sitter wasm files. ` +
    `Tried packages: ${PACKAGE_CANDIDATES.join(", ")}. ` +
    `Checked package.json resolution, cwd, and walking up from __dirname.`
  );
}

const WASMS_DIR = findWasmsDir();

export interface ExtractedSymbol {
  name: string;
  kind: "function" | "class" | "method" | "interface" | "type" | "variable";
  scope: string[];
  signature: string;
  startLine: number;
  endLine: number;
}

let initPromise: Promise<void> | null = null;
const langCache = new Map<string, Language>();

async function ensureInit(): Promise<void> {
  if (!initPromise) initPromise = Parser.init();
  return initPromise;
}

async function loadLanguage(which: "typescript" | "tsx" | "javascript"): Promise<Language> {
  const cached = langCache.get(which);
  if (cached) return cached;
  await ensureInit();
  const lang = await Language.load(join(WASMS_DIR, `tree-sitter-${which}.wasm`));
  langCache.set(which, lang);
  return lang;
}

function pickGrammar(path: string): "typescript" | "tsx" | "javascript" {
  if (path.endsWith(".tsx")) return "tsx";
  if (path.endsWith(".ts")) return "typescript";
  return "javascript";
}

function firstLine(text: string, maxLen = 120): string {
  const line = text.split("\n")[0]!.trim();
  return line.length > maxLen ? line.slice(0, maxLen - 1) + "…" : line;
}

function getName(node: TSNode): string | null {
  const nameNode = node.childForFieldName("name");
  if (nameNode) return nameNode.text;
  for (const child of node.namedChildren) {
    if (
      child &&
      (child.type === "identifier" ||
        child.type === "property_identifier" ||
        child.type === "type_identifier")
    ) {
      return child.text;
    }
  }
  return null;
}

function makeSymbol(
  node: TSNode,
  kind: ExtractedSymbol["kind"],
  scope: string[]
): ExtractedSymbol | null {
  const name = getName(node);
  if (!name) return null;
  return {
    name,
    kind,
    scope,
    signature: firstLine(node.text),
    startLine: node.startPosition.row + 1,
    endLine: node.endPosition.row + 1,
  };
}

function collectFromClass(node: TSNode, out: ExtractedSymbol[]): void {
  const className = getName(node);
  if (!className) return;
  const cls = makeSymbol(node, "class", []);
  if (cls) out.push(cls);

  const body = node.childForFieldName("body");
  if (!body) return;
  for (const child of body.namedChildren) {
    if (!child) continue;
    if (child.type === "method_definition" || child.type === "method_signature") {
      const m = makeSymbol(child, "method", [className]);
      if (m) out.push(m);
    }
  }
}

function extractFromStatement(stmt: TSNode, out: ExtractedSymbol[]): void {
  let target = stmt;
  if (stmt.type === "export_statement") {
    const decl = stmt.childForFieldName("declaration");
    if (!decl) return;
    target = decl;
  }

  switch (target.type) {
    case "function_declaration":
    case "generator_function_declaration": {
      const s = makeSymbol(target, "function", []);
      if (s) out.push(s);
      break;
    }
    case "class_declaration":
    case "abstract_class_declaration": {
      collectFromClass(target, out);
      break;
    }
    case "interface_declaration": {
      const s = makeSymbol(target, "interface", []);
      if (s) out.push(s);
      break;
    }
    case "type_alias_declaration": {
      const s = makeSymbol(target, "type", []);
      if (s) out.push(s);
      break;
    }
    case "lexical_declaration":
    case "variable_declaration": {
      for (const child of target.namedChildren) {
        if (!child || child.type !== "variable_declarator") continue;
        const value = child.childForFieldName("value");
        if (!value) continue;
        if (
          value.type === "arrow_function" ||
          value.type === "function_expression" ||
          value.type === "function"
        ) {
          const nameNode = child.childForFieldName("name");
          if (!nameNode) continue;
          out.push({
            name: nameNode.text,
            kind: "function",
            scope: [],
            signature: firstLine(target.text),
            startLine: child.startPosition.row + 1,
            endLine: child.endPosition.row + 1,
          });
        }
      }
      break;
    }
  }
}

export async function parseFile(
  path: string,
  _language: "typescript" | "javascript",
  content: string
): Promise<ExtractedSymbol[]> {
  const grammar = pickGrammar(path);
  const lang = await loadLanguage(grammar);
  const parser = new Parser();
  parser.setLanguage(lang);

  const tree = parser.parse(content);
  if (!tree) return [];

  const out: ExtractedSymbol[] = [];
  for (const child of tree.rootNode.namedChildren) {
    if (!child) continue;
    extractFromStatement(child, out);
  }

  return out;
}