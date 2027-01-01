import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import pkg from "../package.json";

// The upstream v1.8.0 release asset can be replaced. Check the actual bytes before packing.
const jar = readFileSync("vendor/tla/tla2tools.jar");
if (
  createHash("sha256").update(jar).digest("hex") !==
  "660e7b331afbf57249801377f8352d12d953c838bf94e1dedd6b4c42bc6766c8"
)
  throw new Error("Unexpected tla2tools.jar SHA-256");

const platform = `${process.platform}-${process.arch}`;
const targets = ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"];
if (!targets.includes(platform)) throw new Error(`Unsupported Lean build target: ${platform}`);
// npm pack can run outside the Makefile, which also adds elan to PATH.
process.env.PATH = [join(homedir(), ".elan/bin"), process.env.PATH].join(delimiter);
execFileSync("lake", ["build", "agentdoc-check"], { stdio: "inherit" });
const prefix = execFileSync("lean", ["--print-prefix"], { encoding: "utf8" }).trim();

function manifest(dir: string, data: object) {
  writeFileSync(join(dir, "package.json"), JSON.stringify(data, null, 2) + "\n");
}

// A local npm pack contains the host checker. This directory also packs independently.
const native = join("dist/native", platform);
mkdirSync(native, { recursive: true });
copyFileSync(
  ".lake/build/bin/agentdoc-check",
  join(native, "agentdoc-check"),
  constants.COPYFILE_FICLONE,
);
for (const name of ["LICENSE", "LICENSES"]) {
  copyFileSync(join(prefix, name), join(native, "LEAN-" + name));
}
for (const file of [
  "LICENSE",
  "lean-toolchain",
  "lakefile.toml",
  "AgentDoc.lean",
  "AgentDoc",
  "vendor/lean",
]) {
  cpSync(file, join(native, file), {
    recursive: true,
    filter: (path) => !path.startsWith("AgentDoc/") || path.endsWith(".lean"),
  });
}
manifest(native, {
  name: `${pkg.name}-${platform}`,
  version: pkg.version,
  description: `AgentDoc Lean claim and call graph checker for ${platform}`,
  repository: pkg.repository,
  license: "MIT AND Apache-2.0 AND LGPL-3.0-only",
  files: [
    "agentdoc-check",
    "LEAN-LICENSE*",
    "lean-toolchain",
    "lakefile.toml",
    "AgentDoc.lean",
    "AgentDoc/*.lean",
    "vendor/lean",
  ],
  os: [process.platform],
  cpu: [process.arch],
  publishConfig: pkg.publishConfig,
});

// Both CLI layouts bundle the TypeScript compiler for project-local call resolution.
mkdirSync("dist/typescript", { recursive: true });
for (const file of ["LICENSE.txt", "ThirdPartyNoticeText.txt"]) {
  copyFileSync(join("node_modules/typescript-api", file), join("dist/typescript", file));
}

// The registry CLI downloads just the matching executable through npm.
const registry = "dist/registry";
const files = ["dist/cli.js", "dist/typescript", "vendor/tla"];
for (const file of ["LICENSE", "README.md", ...files]) {
  cpSync(file, join(registry, file), { recursive: true });
}
manifest(registry, {
  ...pkg,
  files,
  scripts: undefined,
  devDependencies: undefined,
  optionalDependencies: Object.fromEntries(
    targets.map((target) => [`${pkg.name}-${target}`, pkg.version]),
  ),
});
