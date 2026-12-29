#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readSync } from "node:fs";
import { basename, dirname, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import skill from "../skill/SKILL.md" with { type: "text" };
import pkg from "../package.json";
import { check, type Finding } from "./check.ts";
import { type Module } from "./config.ts";
import { findRef, refSource } from "./html.ts";
import { sectionText, slug } from "./md.ts";
import { decode, splitFragment } from "./refs.ts";
import { isHtmlDoc, isMarkdown, findRoot, openRepo } from "./repo.ts";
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
import { type Route, walk } from "./walk.ts";

const TLC_USAGE = "agentdoc tlc [TLC options] <model.tla>";
const HELP = `agentdoc ${pkg.version}: check and scaffold agent docs

Usage:
  agentdoc init [--dir D] [--name N] [--summary S] [--module path=stack ...] [--lang en,zh] [--yes]
  agentdoc check [DIR] [--walk] [--json] [--lang en,zh]
  ${TLC_USAGE}          run the bundled TLA+ checker (Java 11+)
  agentdoc walk [DIR] [--json]                    count route tokens
  agentdoc map [DIR] [--json]                     doc-to-code pointers and file coverage
  agentdoc add module <path> [--stack S]
  agentdoc add decision "<title>" [--instead-of "<alternative>"]
  agentdoc add doc <module>-<topic> [--html]
  agentdoc read <doc>[#<ref>] [--dir D]               print a doc, a markdown section or an HTML reference target
  agentdoc intake <spec-file>                     record conflicts from a spec
  agentdoc index                                  rebuild the decision table
  agentdoc skill                                  print the project skill
  agentdoc skill install                          install the project skill
`;

// A java launcher on PATH can be a stub with no installed runtime.
const probe = spawnSync("java", ["-version"], { encoding: "utf8", timeout: 3000 });
const major = /\bversion\s+"(\d+)/.exec(probe.stderr || probe.stdout || "")?.[1];
const hasJava = probe.status === 0 && Number(major) >= 11;
if (!hasJava) {
  console.error(
    "agentdoc: warning: Java 11+ unavailable on PATH. Install a Java runtime to run TLC.",
  );
}

// Pass TLC's flags through unchanged, including -config and -workers.
const args = process.argv.slice(2);
const isTlc = args[0] === "tlc";
const { values: v, positionals: pos } = parseArgs({
  args: isTlc ? [] : args,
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
    html: { type: "boolean" },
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
  if (v.json) console.log(JSON.stringify({ budget: repo.cfg.walkMaxTokens, routes }, null, 2));
  else printRoutes(routes, repo.cfg.walkMaxTokens);
  return routes.filter((r) => r.over).length;
}

function printRoutes(routes: Route[], budget: number) {
  for (const r of routes) {
    console.log(`${r.over ? "OVER" : "ok  "}  ${r.entry}  ${r.total} tokens (budget ${budget})`);
    for (const p of [...r.parts].sort((a, b) => b.tokens - a.tokens))
      console.log(`        ${String(p.tokens).padStart(6)}  ${p.label}`);
  }
}

/**
 * The text an agent loads for a citation: a whole doc, the markdown section a heading slug
 * names, or the source of the HTML reference target an id names.
 */
function readPart(cwd: string, spec: string): string {
  const [path, ref] = splitFragment(spec);
  const repo = openRepo(findRoot(cwd));
  const fromCwd = relative(repo.root, resolve(cwd, path));
  const file = repo.exists(fromCwd) ? fromCwd : path;
  if (!repo.exists(file)) throw new Error(`not found: ${path}`);
  if (isMarkdown(file)) {
    const doc = repo.doc(file);
    if (!ref) return doc.lines.join("\n");
    const h = doc.headings.find((x) => slug(x.text) === decode(ref));
    if (h) return sectionText(doc, h);
    const known = doc.headings.map((x) => "#" + slug(x.text)).join(" ");
    throw new Error(`no heading for #${ref} in ${file}; headings: ${known}`);
  }
  if (!isHtmlDoc(repo, file)) throw new Error(`${file} is not a markdown file or an HTML doc`);
  const doc = repo.html(file);
  if (!ref) return doc.source;
  const r = findRef(doc, decode(ref));
  if (r) return refSource(doc, r);
  const known = doc.refs.map((x) => "#" + x.id).join(" ") || "none";
  throw new Error(`no reference target #${ref} in ${file}; targets: ${known}`);
}

function ask(question: string, fallback: string): string {
  if (v.yes || !process.stdin.isTTY) return fallback;
  process.stdout.write(`${question}${fallback ? ` [${fallback}]` : ""}: `);
  return readLine().trim() || fallback;
}

/** One line from stdin, read synchronously: node has no prompt(). */
function readLine(): string {
  const bytes: number[] = [];
  const buf = Buffer.alloc(1);
  try {
    while (readSync(0, buf, 0, 1, null) === 1 && buf[0] !== 10) bytes.push(buf[0] ?? 0);
  } catch {
    // stdin closed or not readable: use what was typed so far
  }
  return Buffer.from(bytes).toString("utf8");
}

const parseModule = (s: string): Module => {
  const [path = "", stack] = s.split("=");
  return stack ? { path: path.trim(), stack: stack.trim() } : { path: path.trim() };
};

function main(): number {
  if (isTlc) {
    if (args.length === 1 || args[1] === "--help" || args[1] === "-h") {
      console.log(`Usage: ${TLC_USAGE}
Example: agentdoc tlc -config Job.cfg Job.tla

Run agentdoc tlc -help for all TLC options.`);
      return args.length === 1 ? 1 : 0;
    }
    if (!hasJava) return 2;
    // Bun's standalone executable has a virtual module directory.
    const base = import.meta.dirname.startsWith("/$bunfs/")
      ? dirname(process.execPath)
      : import.meta.dirname;
    const jar = resolve(base, "../vendor/tla/tla2tools.jar");
    const tlc = spawnSync("java", ["-jar", jar, ...args.slice(1)], { stdio: "inherit" });
    if (tlc.error) throw tlc.error;
    return tlc.status ?? 2;
  }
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
      const repo = openRepo(findRoot(dir), v.lang ? { langs: v.lang.split(",") } : {});
      const findings = check(repo);
      if (!v.json) {
        // print both reports before combining their exit status
        const failed = printFindings(findings);
        const over = v.walk ? printWalk(dir) : 0;
        return failed || over ? 1 : 0;
      }
      // one JSON document: findings with their counts, plus the routes when --walk is given
      const errors = findings.filter((f) => f.severity === "error").length;
      const routes = v.walk ? walk(repo) : undefined;
      const walked = routes ? { budget: repo.cfg.walkMaxTokens, routes } : {};
      const report = { errors, warnings: findings.length - errors, findings, ...walked };
      console.log(JSON.stringify(report, null, 2));
      return errors || routes?.some((r) => r.over) ? 1 : 0;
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
      } else if (what === "doc") report(addDoc(root, arg, v.html));
      else throw new Error(`unknown: add ${what}`);
      return 0;
    }
    case "read":
      if (!rest[0]) throw new Error("usage: agentdoc read <doc>[#<ref>]");
      process.stdout.write(readPart(resolve(v.dir ?? cwd), rest[0]).replace(/\n*$/, "\n"));
      return 0;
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
