import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const envPath = resolve(process.cwd(), "../../.env");

if (existsSync(envPath)) {
  require("dotenv").config({ path: envPath });
}