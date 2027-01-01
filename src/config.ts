import { Schema } from "effect";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const CONFIG_FILE = "agentdoc.json";

const ModuleEntry = Schema.Struct({ path: Schema.String, stack: Schema.optional(Schema.String) });

// Every field is optional so `check` also runs on repos that agentdoc did not create.
const ConfigFile = Schema.Struct({
  name: Schema.optional(Schema.String),
  /** first entry is the primary language; others get name.<lang>.md mirrors in docsDir */
  langs: Schema.optional(Schema.Array(Schema.String)),
  docsDir: Schema.optional(Schema.String),
  designDoc: Schema.optional(Schema.String),
  /** line budget for every AGENTS.md */
  entryMaxLines: Schema.optional(Schema.Number),
  /** token budget for one module route: root AGENTS.md + module AGENTS.md + what it cites */
  walkMaxTokens: Schema.optional(Schema.Number),
  /** map warns for a folder whose share of pinned files is below this, 0 to 1 */
  mapMinPinned: Schema.optional(Schema.Number),
  modules: Schema.optional(Schema.Array(ModuleEntry)),
  /** directory names never scanned */
  skip: Schema.optional(Schema.Array(Schema.String)),
  /** files that must point at their sibling AGENTS.md */
  pointers: Schema.optional(Schema.Array(Schema.String)),
  /** per-rule override: "off" drops the rule's findings, "warn" and "error" set their severity */
  rules: Schema.optional(Schema.Record(Schema.String, Schema.Literals(["off", "warn", "error"]))),
});

export type ConfigFile = typeof ConfigFile.Type;
export type Module = { path: string; stack?: string };

export type Config = {
  name: string;
  langs: string[];
  docsDir: string;
  designDoc: string;
  entryMaxLines: number;
  walkMaxTokens: number;
  mapMinPinned: number;
  /** undefined: infer from folders that hold an AGENTS.md */
  modules: Module[] | undefined;
  skip: string[];
  pointers: string[];
  rules: Record<string, "off" | "warn" | "error">;
};

export const DEFAULTS = {
  langs: ["en"],
  docsDir: "docs",
  designDoc: "docs/design.md",
  entryMaxLines: 60,
  walkMaxTokens: 8000,
  mapMinPinned: 0.5,
  skip: [
    "node_modules",
    "vendor",
    "vendors",
    "third_party",
    "dist",
    "build",
    "target",
    ".git",
    ".lake",
    ".venv",
  ],
  pointers: ["CLAUDE.md"],
};

export function loadConfig(root: string): Config {
  const raw = readConfigFile(root);
  return {
    name: raw.name ?? root.split("/").pop() ?? "project",
    langs: [...(raw.langs ?? DEFAULTS.langs)],
    docsDir: raw.docsDir ?? DEFAULTS.docsDir,
    designDoc: raw.designDoc ?? DEFAULTS.designDoc,
    entryMaxLines: raw.entryMaxLines ?? DEFAULTS.entryMaxLines,
    walkMaxTokens: raw.walkMaxTokens ?? DEFAULTS.walkMaxTokens,
    mapMinPinned: raw.mapMinPinned ?? DEFAULTS.mapMinPinned,
    modules: raw.modules?.map((m) => ({ ...m })),
    skip: [...(raw.skip ?? DEFAULTS.skip)],
    pointers: [...(raw.pointers ?? DEFAULTS.pointers)],
    rules: { ...raw.rules },
  };
}

export function readConfigFile(root: string): ConfigFile {
  const path = join(root, CONFIG_FILE);
  return existsSync(path)
    ? Schema.decodeUnknownSync(ConfigFile)(JSON.parse(readFileSync(path, "utf8")))
    : {};
}

export function writeConfigFile(root: string, cfg: ConfigFile): void {
  writeFileSync(join(root, CONFIG_FILE), JSON.stringify(cfg, null, 2) + "\n");
}
