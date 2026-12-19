import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, type Finding } from "../src/check.ts";
import { type Config } from "../src/config.ts";
import { openRepo } from "../src/repo.ts";

export const FIXTURE = join(import.meta.dir, "fixtures/mini");

export function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "agentdoc-test-"));
}

/** Copy a tree to a fresh temp dir, keeping CLAUDE.md symlinks as symlinks. */
export function copyTree(src: string): string {
  const dir = tempDir();
  cpSync(src, dir, { recursive: true, verbatimSymlinks: true });
  return dir;
}

export function run(dir: string, overrides: Partial<Config> = {}): Finding[] {
  return check(openRepo(dir, overrides));
}

export function replaceIn(dir: string, rel: string, from: string | RegExp, to: string) {
  const p = join(dir, rel);
  const text = readFileSync(p, "utf8");
  const next = text.replace(from, to);
  if (next === text) throw new Error(`mutation did not apply in ${rel}: ${from}`);
  writeFileSync(p, next);
}

export const errors = (fs: Finding[]) => fs.filter((f) => f.severity === "error");
