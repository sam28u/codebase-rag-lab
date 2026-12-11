import type { AgentState } from "./types";
import {
  routerNode,
  retrieveNode,
  gradeNode,
  rewriteNode,
  generateNode,
  verifyNode,
} from "./nodes";

const MAX_RETRIES = 2;

export async function runAgent(repoId: string, query: string): Promise<AgentState> {
  // Initialize state
  let state: AgentState = {
    repoId,
    query,
    chunks: [],
    retries: 0,
  };

  try {
    // 1. Router
    const routerUpdates = await routerNode(state);
    state = { ...state, ...routerUpdates };

    // 2. Agentic Loop (Retrieve -> Grade -> Rewrite)
    let sufficient = false;
    
    while (state.retries <= MAX_RETRIES) {
      // Retrieve
      const retrieveUpdates = await retrieveNode(state);
      state = { ...state, ...retrieveUpdates };

      // Grade
      const gradeUpdates = await gradeNode(state);
      state = { ...state, ...gradeUpdates };

      if (state.sufficient) {
        sufficient = true;
        break;
      }

      if (state.retries >= MAX_RETRIES) {
        break;
      }

      // Rewrite (only if we are going to loop again)
      const rewriteUpdates = await rewriteNode(state);
      state = { ...state, ...rewriteUpdates };
    }

    // 3. Fail Closed (Abstention)
    if (!sufficient) {
      return {
        ...state,
        failed: true,
        failedReason: "INSUFFICIENT_EVIDENCE: Could not find the answer in the codebase.",
      };
    }

    // 4. Generate
    const generateUpdates = await generateNode(state);
    state = { ...state, ...generateUpdates };

    // 5. Verify
    const verifyUpdates = await verifyNode(state);
    state = { ...state, ...verifyUpdates };

    // 6. Final Fail Closed Check (Citation Hallucination)
    if (!state.verified) {
      return {
        ...state,
        failed: true,
        failedReason: `CITATION_VERIFICATION_FAILED: ${state.verifyReason}`,
      };
    }

    return state;
  } catch (error) {
    return {
      ...state,
      failed: true,
      failedReason: `AGENT_ERROR: ${(error as Error).message}`,
    };
  }
}