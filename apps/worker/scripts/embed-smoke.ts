import { VoyageAIClient, VoyageAIError } from "voyageai";

const apiKey = process.env.VOYAGE_API_KEY;
if (!apiKey) {
  throw new Error("VOYAGE_API_KEY is not set");
}

const client = new VoyageAIClient({ apiKey });

async function main() {
  console.log("Sending one embed request to voyage-code-3...");

  try {
    const response = await client.embed({
      input: ["export function add(a: number, b: number) { return a + b; }"],
      model: "voyage-code-3",
      inputType: "document",
    });

    const vector = response.data?.[0]?.embedding;
    if (!vector || vector.length === 0) {
      throw new Error(
        `Empty embedding in response: ${JSON.stringify(response)}`,
      );
    }
    console.log(`✓ Embedding dimensions: ${vector.length}`);
    console.log(`✓ Model used: ${response.model}`);
    console.log(
      `✓ First 5 values: [${vector
        .slice(0, 5)
        .map((v) => v.toFixed(4))
        .join(", ")}...]`,
    );
  } catch (err) {
    if (err instanceof VoyageAIError) {
      console.error(`✗ VoyageAIError ${err.statusCode}: ${err.message}`);
      console.error(`  Body: ${err.body}`);
    } else {
      console.error(`✗ Unexpected error:`, err);
    }
    process.exit(1);
  }
}

main();
