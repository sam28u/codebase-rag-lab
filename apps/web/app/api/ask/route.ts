import { NextResponse } from "next/server";
import { z } from "zod";
import { runAgent } from "@repo/core";

const Body = z.object({
  repoId: z.string().uuid(),
  query: z.string().min(1).max(500),
});

export async function POST(req: Request) {
  // 1. Parse & Validate
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch (e) {
    return NextResponse.json({ error: "invalid body", detail: String(e) }, { status: 400 });
  }

  const { repoId, query } = body;
  const t0 = Date.now();

  try {
    // 2. Run the Agent
    const state = await runAgent(repoId, query);
    const latencyMs = Date.now() - t0;

    // 3. Handle Abstention (Fail-Closed)
    if (state.failed) {
      return NextResponse.json(
        {
          answer: null,
          reason: state.failedReason,
          query,
          latencyMs,
          // Return the chunks anyway so the UI can show "here is what I found, but couldn't be sure"
          chunks: state.chunks.slice(0, 5).map((c) => ({
            filePath: c.filePath,
            startLine: c.startLine,
            endLine: c.endLine,
          })),
        },
        { status: 200 } // 200 OK because the request succeeded, even if the agent couldn't answer
      );
    }

    // 4. Return Successful Answer
    return NextResponse.json({
      answer: state.answer,
      citations: state.citations,
      query,
      intent: state.intent,
      latencyMs,
      retries: state.retries,
      gradeReason: state.gradeReason,
    });

  } catch (error) {
    console.error("[api/ask] fatal error:", error);
    return NextResponse.json(
      { error: "internal error", detail: (error as Error).message },
      { status: 500 }
    );
  }
}