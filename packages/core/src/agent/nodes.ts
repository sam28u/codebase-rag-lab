import { z } from "zod";
import { getLLM, LLM_MODEL } from "./llm";
import type { AgentState, Intent, Citation } from "./types";
import {
  embedQuery,
  vectorSearch,
  lexicalSearch,
  fuse,
} from "../retrieval/index";

// --- Helpers ---

function getMessageContent(response: any): string {
  const content = response.choices?.[0]?.message?.content;
  if (!content) throw new Error("LLM returned empty response");
  return content;
}

function parseJSON<T>(text: string, schema: z.ZodType<T>): T {
  try {
    const cleaned = text
      .replace(/```json/g, "")
      .replace(/```/g, "")
      .trim();
    return schema.parse(JSON.parse(cleaned));
  } catch (e) {
    throw new Error(`Failed to parse LLM JSON: ${text}`);
  }
}

// ==========================================
// NODE 1: ROUTER
// ==========================================
export async function routerNode(
  state: AgentState,
): Promise<Partial<AgentState>> {
  const llm = getLLM();
  const response = await llm.chat.completions.create({
    model: LLM_MODEL,
    messages: [
      {
        role: "system",
        content: `You are a query classifier for a code search engine.
Classify the user's query into exactly one of these categories:
- "symbolic": asks about a specific named function, class, or variable (e.g., "where is getUser defined").
- "semantic": asks a conceptual question without specific names (e.g., "how does auth work").
- "architectural": asks about a multi-file flow or process (e.g., "how does checkout work end to end").
- "mixed": a combination.

Return ONLY valid JSON matching this schema: {"intent": "symbolic" | "semantic" | "architectural" | "mixed"}`,
      },
      { role: "user", content: state.query },
    ],
    response_format: { type: "json_object" },
  });

  const parsed = parseJSON(
    getMessageContent(response),
    z.object({
      intent: z.enum(["symbolic", "semantic", "architectural", "mixed"]),
    }),
  );

  return { intent: parsed.intent as Intent };
}

// ==========================================
// NODE 2: RETRIEVE
// ==========================================
export async function retrieveNode(
  state: AgentState,
): Promise<Partial<AgentState>> {
  const vec = await embedQuery(state.query);

  const [vecHits, lexHits] = await Promise.all([
    vectorSearch(state.repoId, vec, 15),
    lexicalSearch(state.repoId, state.query, 15),
  ]);

  const fused = fuse(vecHits, lexHits, 10);

  return { chunks: fused };
}

// ==========================================
// NODE 3: GRADE
// ==========================================
export async function gradeNode(
  state: AgentState,
): Promise<Partial<AgentState>> {
  if (state.chunks.length === 0) {
    return { sufficient: false, gradeReason: "No results found." };
  }

  const llm = getLLM();

  const context = state.chunks
    .map(
      (c, i) =>
        `[${i + 1}] ${c.filePath} (lines ${c.startLine}-${c.endLine})\n${c.content.slice(0, 300)}...`,
    )
    .join("\n\n");

  const response = await llm.chat.completions.create({
    model: LLM_MODEL,
    messages: [
      {
        role: "system",
        content: `You are a grader. Your job is to decide if the provided code chunks contain enough information to answer the user's question.
Do not guess. If the chunks are only tangentially related, or missing the core logic, mark as insufficient.
Return ONLY valid JSON matching this schema: {"sufficient": boolean, "reason": "short explanation"}`,
      },
      {
        role: "user",
        content: `Question: ${state.query}\n\nCode Chunks:\n${context}`,
      },
    ],
    response_format: { type: "json_object" },
  });

  const parsed = parseJSON(
    getMessageContent(response),
    z.object({ sufficient: z.boolean(), reason: z.string() }),
  );

  return { sufficient: parsed.sufficient, gradeReason: parsed.reason };
}

// ==========================================
// NODE 4: REWRITE
// ==========================================
export async function rewriteNode(
  state: AgentState,
): Promise<Partial<AgentState>> {
  const llm = getLLM();
  const response = await llm.chat.completions.create({
    model: LLM_MODEL,
    messages: [
      {
        role: "system",
        content: `You are a search query optimizer. The previous search didn't find the right code.
Rewrite the query to use more specific technical terms, library names, or function names that might appear in the codebase.
Return ONLY valid JSON matching this schema: {"query": "new search string"}`,
      },
      {
        role: "user",
        content: `Original query: ${state.query}\nReason it failed: ${state.gradeReason}`,
      },
    ],
    response_format: { type: "json_object" },
  });

  const parsed = parseJSON(
    getMessageContent(response),
    z.object({ query: z.string() }),
  );

  return { query: parsed.query, retries: state.retries + 1 };
}

// ==========================================
// NODE 5: GENERATE
// ==========================================
export async function generateNode(
  state: AgentState,
): Promise<Partial<AgentState>> {
  const llm = getLLM();

  const context = state.chunks
    .map(
      (c, i) =>
        `[${i + 1}] ${c.filePath}:${c.startLine}-${c.endLine}\n${c.content}`,
    )
    .join("\n\n");

  const response = await llm.chat.completions.create({
    model: LLM_MODEL,
    messages: [
      {
        role: "system",
        content: `You are an expert software engineer answering a question about a codebase.
You must answer based ONLY on the provided code chunks.

CRITICAL INSTRUCTION: You MUST cite your sources using bracketed numbers like [1], [2], etc. corresponding to the chunk numbers provided below.
If you use information from chunk 1, you must include [1] in your sentence.
If the code chunks do not contain the answer, respond exactly with: "INSUFFICIENT_EVIDENCE"`,
      },
      {
        role: "user",
        content: `Question: ${state.query}\n\nCode Chunks:\n${context}`,
      },
    ],
  });

  const rawAnswer = getMessageContent(response);

  const citationRegex = /\[(\d+)\]/g;
  const matches = [...rawAnswer.matchAll(citationRegex)];
  const citedIndices = [
    ...new Set(matches.map((m) => parseInt(m[1]!, 10) - 1)),
  ];

  const citations: Citation[] = citedIndices.map((idx) => {
    const chunk = state.chunks[idx];
    if (!chunk) throw new Error(`LLM cited [${idx + 1}] but it doesn't exist.`);
    return {
      n: idx + 1,
      chunkId: chunk.chunkId,
      filePath: chunk.filePath,
      startLine: chunk.startLine,
      endLine: chunk.endLine,
    };
  });

  return { rawAnswer, answer: rawAnswer, citations };
}

// ==========================================
// NODE 6: VERIFY
// ==========================================
export async function verifyNode(
  state: AgentState,
): Promise<Partial<AgentState>> {
  // 1. Check if the LLM explicitly gave up and refused to answer
  if (state.rawAnswer?.includes("INSUFFICIENT_EVIDENCE")) {
    return {
      verified: false,
      verifyReason: "LLM determined the provided chunks were insufficient.",
    };
  }

  // 2. Check if the LLM generated an answer but forgot to include citations
  if (!state.citations || state.citations.length === 0) {
    return {
      verified: false,
      verifyReason:
        "LLM generated an answer but forgot to cite sources using [1], [2].",
    };
  }

  // 3. Verify that every cited chunk actually exists in the retrieved chunks
  for (const cit of state.citations) {
    const chunk = state.chunks.find((c) => c.chunkId === cit.chunkId);
    if (!chunk) {
      return {
        verified: false,
        verifyReason: `Cited chunk ${cit.n} doesn't exist in the retrieved context.`,
      };
    }
  }

  return { verified: true };
}
