export type QuestionCategory =
  | "semantic"      // natural language, no exact identifier
  | "symbolic"      // exact identifier mentioned
  | "architectural" // multi-file flow
  | "unanswerable"; // answer is not in the repo

export type GroundTruthMode = "file" | "lines" | "symbol";

export interface GroundTruth {
  /** How the scorer matches hits. "file" = any chunk in this file is a hit.
   *  "lines" = chunk must overlap [lineStart, lineEnd].
   *  "symbol" = chunk must reference this symbol name. */
  mode: GroundTruthMode;
  filePath: string;
  lineStart?: number;
  lineEnd?: number;
  symbolName?: string;
}

export interface GoldenQuestion {
  id: string;             // "q001"
  repo: string;           // "vercel/commerce"
  category: QuestionCategory;
  question: string;
  answerable: boolean;
  /** Required for answerable, forbidden for unanswerable. */
  groundTruth?: GroundTruth;
  /** Optional: free-form note about why this is the ground truth. */
  note?: string;
}

export interface GoldenSet {
  repo: string;
  version: string;        // "v1"
  createdAt: string;      // ISO date
  questions: GoldenQuestion[];
}