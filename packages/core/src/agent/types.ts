import type { FusedHit } from "../retrieval/fuse.js";

export type Intent = "semantic" | "symbolic" | "architectural" | "mixed";

export interface Citation {
  n: number;
  chunkId: string;
  filePath: string;
  startLine: number;
  endLine: number;
}

export interface AgentState {
  // Input
  repoId: string;
  query: string;

  // Routing
  intent?: Intent;

  // Retrieval
  chunks: FusedHit[];
  retries: number;

  // Grading
  sufficient?: boolean;
  gradeReason?: string;

  // Generation
  answer?: string; 
  rawAnswer?: string;
  citations?: Citation[];

  // Verification
  verified?: boolean;
  verifyReason?: string;

  // Failure
  failed?: boolean;
  failedReason?: string;
}