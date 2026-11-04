import { simpleGit } from "simple-git";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function cloneRepo(owner: string, name: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "crl-"));
  const url = `https://github.com/${owner}/${name}.git`;
  const git = simpleGit();

  try {
    await git.clone(url, dir, ["--depth", "1", "--single-branch", "--no-tags"]);
  } catch (err) {
    throw new Error(`Failed to clone ${url}: ${(err as Error).message}`);
  }

  return dir;
}