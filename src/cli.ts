#!/usr/bin/env bun
import { basename, resolve } from "node:path";
import { parseArgs } from "node:util";
import skill from "../skill/SKILL.md" with { type: "text" };
import pkg from "../package.json";
import { check, type Finding } from "./check.ts";
import { type Module } from "./config.ts";
import { findRoot, openRepo } from "./repo.ts";
import {
  type Result,
  addDecision,
  addDoc,
  addModule,
  index,
  init,
  installSkill,
  intake,
} from "./scaffold.ts";
import { docMap, formatMap } from "./map.ts";
import { walk } from "./walk.ts";

const HELP = `agentdoc ${pkg.version}: check and scaffold agent docs

Usage:
  agentdoc init [--dir D] [--name N] [--summary S] [--module path=stack ...] [--lang en,zh] [--yes]
  agentdoc check [DIR] [--walk] [--lang en,zh]
  agentdoc walk [DIR]                             count route tokens
  agentdoc map [DIR] [--json]                     doc-to-code pointers and file coverage
  agentdoc add module <path> [--stack S]
  agentdoc add decision "<title>" [--instead-of "<alternative>"]
  agentdoc add doc <module>-<topic>
  agentdoc intake <spec-file>                     record conflicts from a spec
  agentdoc index                                  rebuild the decision table
  agentdoc skill                                  print the project skill
  agentdoc skill install                          install the project skill
`;

const { values: v, positionals: pos } = parseArgs({
  args: Bun.argv.slice(2),
  allowPositionals: true,
  options: {
    dir: { type: "string" },
    name: { type: "string" },
    summary: { type: "string" },
    module: { type: "string", multiple: true },
    lang: { type: "string" },
    stack: { type: "string" },
    "instead-of": { type: "string" },
    walk: { type: "boolean" },
    json: { type: "boolean" },
    yes: { type: "boolean", short: "y" },
    help: { type: "boolean", short: "h" },
    version: { type: "boolean" },
  },
});

const [cmd, ...rest] = pos;

function report(r: Result) {
  for (const f of r.written) console.log(`wrote   ${f}`);
  for (const f of r.skipped) console.log(`exists  ${f} (left as is)`);
  for (const n of r.notes) console.log(`note    ${n}`);
}

function printFindings(fs: Finding[]): number {
  for (const f of fs)
    console.log(
      `${f.file}:${f.line}  ${f.severity === "error" ? "error" : "warn "}  ${f.rule}  ${f.message}`,
    );
  const errors = fs.filter((f) => f.severity === "error").length;
  console.log(`${errors} errors, ${fs.length - errors} warnings`);
  return errors;
}

function printWalk(dir: string): number {
  const repo = openRepo(findRoot(dir));
  const routes = walk(repo);
  for (const r of routes) {
    console.log(
      `${r.over ? "OVER" : "ok  "}  ${r.entry}  ${r.total} tokens (budget ${repo.cfg.walkMaxTokens})`,
    );
    for (const p of [...r.parts].sort((a, b) => b.tokens - a.tokens))
      console.log(`        ${String(p.tokens).padStart(6)}  ${p.label}`);
  }
  return routes.filter((r) => r.over).length;
}

function ask(question: string, fallback: string): string {
  if (v.yes || !process.stdin.isTTY) return fallback;
  return prompt(`${question}${fallback ? ` [${fallback}]` : ""}:`)?.trim() || fallback;
}

const parseModule = (s: string): Module => {
  const [path = "", stack] = s.split("=");
  return stack ? { path: path.trim(), stack: stack.trim() } : { path: path.trim() };
};

function main(): number {
  if (v.version) return (void console.log(pkg.version), 0);
  if (v.help) return (void console.log(HELP), 0);
  if (!cmd) return (void console.log(HELP), 1);
  const cwd = process.cwd();
  switch (cmd) {
    case "init": {
      const dir = resolve(v.dir ?? cwd);
      const name = v.name ?? ask("Product name", basename(dir));
      const summary = v.summary ?? ask("Summary", "");
      const modules = (v.module ?? ask("Modules (path=stack; ...)", "").split(";"))
        .map((s) => s.trim())
        .filter(Boolean)
        .map(parseModule);
      const langs = (v.lang ?? ask("Languages", "en"))
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      report(init({ dir, name, summary, modules, langs }));
      return 0;
    }
    case "check": {
      const dir = resolve(rest[0] ?? v.dir ?? cwd);
      const errors = printFindings(
        check(openRepo(findRoot(dir), v.lang ? { langs: v.lang.split(",") } : {})),
      );
      const over = v.walk ? printWalk(dir) : 0;
      return errors || over ? 1 : 0;
    }
    case "walk":
      return printWalk(resolve(rest[0] ?? v.dir ?? cwd)) ? 1 : 0;
    case "map": {
      // coverage is advisory: warnings only, exit 0
      const map = docMap(openRepo(findRoot(resolve(rest[0] ?? v.dir ?? cwd))));
      const color = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
      console.log(v.json ? JSON.stringify(map, null, 2) : formatMap(map, color));
      return 0;
    }
    case "add": {
      const [what, arg] = rest;
      const root = findRoot(resolve(v.dir ?? cwd));
      if (!arg) throw new Error("usage: agentdoc add module|decision|doc <arg>");
      if (what === "module") report(addModule(root, arg, v.stack));
      else if (what === "decision") {
        const r = addDecision(root, arg, v["instead-of"]);
        console.log(`added   D${r.id}`);
        report(r);
      } else if (what === "doc") report(addDoc(root, arg));
      else throw new Error(`unknown: add ${what}`);
      return 0;
    }
    case "intake":
      if (!rest[0]) throw new Error("usage: agentdoc intake <spec-file>");
      report(intake(findRoot(resolve(v.dir ?? cwd)), rest[0]));
      return 0;
    case "index":
      report(index(findRoot(resolve(v.dir ?? cwd))));
      return 0;
    case "skill":
      if (rest[0] === "install") report(installSkill(findRoot(resolve(v.dir ?? cwd)), skill));
      else if (rest[0]) throw new Error(`unknown: skill ${rest[0]}`);
      else process.stdout.write(skill);
      return 0;
    default:
      console.error(`unknown command: ${cmd}\n\n${HELP}`);
      return 1;
  }
}

try {
  process.exitCode = main();
} catch (e) {
  console.error(`agentdoc: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 2;
}
