ALTER TABLE "chunk_embeddings" ALTER COLUMN "model_name" SET DEFAULT 'voyage-code-3';--> statement-breakpoint
ALTER TABLE "chunk_embeddings" ALTER COLUMN "embedding" SET DATA TYPE vector(1024);