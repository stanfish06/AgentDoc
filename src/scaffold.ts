// Commands that write files: init, add module|decision|doc|model, intake, index.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import architectureTpl from "../templates/architecture.md" with { type: "text" };
import callstacksTpl from "../templates/callstacks.md" with { type: "text" };
import decisionTpl from "../templates/decision.md" with { type: "text" };
import conflictsTpl from "../templates/design-conflicts.md" with { type: "text" };
import designTpl from "../templates/design.md" with { type: "text" };
import docHtmlTpl from "../templates/doc.html" with { type: "text" };
import docTpl from "../templates/doc.md" with { type: "text" };
import docsAgentsTpl from "../templates/docs-agents.md" with { type: "text" };
import makefileTpl from "../templates/Makefile" with { type: "text" };
import modelConfig from "../templates/model.cfg" with { type: "text" };
import modelTpl from "../templates/model.tla" with { type: "text" };
import moduleAgentsTpl from "../templates/module-agents.md" with { type: "text" };
import rootAgentsTpl from "../templates/root-agents.md" with { type: "text" };
import skill from "../skill/SKILL.md" with { type: "text" };
import testingTpl from "../templates/testing.md" with { type: "text" };
import {
  type ConfigFile,
  type Module,
  CONFIG_FILE,
  loadConfig,
  readConfigFile,
  writeConfigFile,
} from "./config.ts";
import { parseDoc } from "./md.ts";
import { decisionRecords } from "./refs.ts";
import { openRepo } from "./repo.ts";

// bun's types declare every *.html import as an HTMLBundle; `with { type: "text" }` yields the string
const docHtml = docHtmlTpl as unknown as string;

export type Result = { written: string[]; skipped: string[]; notes: string[] };
const result = (): Result => ({ written: [], skipped: [], notes: [] });

const FILL = "TODO(fill)";

// Templates store the fill marker as {{fill}} so this repo's own docs can pass `check`.
const render = (tpl: string, vars: Record<string, string>) =>
  tpl
    .replaceAll("{{fill}}", FILL)
    .replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? `{{${k}}}`);

/** A mirror starts as the primary text with a translate marker, so headings line up from the start. */
const mirrorOf = (text: string, lang: string) =>
  text.replace(/^(# .*\n)/, `$1\nTODO(fill): translate this file into ${lang}.\n`);
const mirrorPath = (p: string, lang: string) => p.replace(/\.md$/, `.${lang}.md`);

function writeNew(root: string, rel: string, content: string, r: Result) {
  const abs = join(root, rel);
  if (existsSync(abs)) return void r.skipped.push(rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content);
  r.written.push(rel);
}

/** Write a doc in docs/ plus one mirror per extra language. */
function writeDoc(root: string, rel: string, content: string, langs: string[], r: Result) {
  writeNew(root, rel, content, r);
  for (const l of langs.slice(1)) writeNew(root, mirrorPath(rel, l), mirrorOf(content, l), r);
}

function pointer(root: string, dir: string, name: string, r: Result) {
  const rel = join(dir, name);
  const abs = join(root, rel);
  try {
    lstatSync(abs);
    return void r.skipped.push(rel);
  } catch {
    symlinkSync("AGENTS.md", abs);
    r.written.push(rel);
  }
}

const moduleLine = (m: Module) => `- \`${m.path}/\`: ${m.stack ?? "TODO(fill): stack and purpose"}`;
const moduleRow = (m: Module) => `| \`${m.path}/\` | ${m.stack ?? "TODO(fill)"} | TODO(fill) |`;

export const SKILL_PATH = ".agents/skills/agentdoc/SKILL.md";
const CLAUDE_SKILL_LINK = ".claude/skills/agentdoc";

/**
 * Install the project skill: SKILL.md under .agents/skills/ (read by Codex, Gemini CLI and the root AGENTS.md route)
 * and a .claude/skills/ symlink to the same folder, since Claude Code only reads project skills there.
 */
export function installSkill(root: string, skill: string): Result {
  const r = result();
  const abs = join(root, SKILL_PATH);
  if (existsSync(abs) && readFileSync(abs, "utf8") === skill) r.skipped.push(SKILL_PATH);
  else {
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, skill);
    r.written.push(SKILL_PATH);
  }
  const link = join(root, CLAUDE_SKILL_LINK);
  const target = "../../.agents/skills/agentdoc";
  let st;
  try {
    st = lstatSync(link);
  } catch {
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(target, link);
    r.written.push(CLAUDE_SKILL_LINK);
    return r;
  }
  if (st.isSymbolicLink() && readlinkSync(link) === target) r.skipped.push(CLAUDE_SKILL_LINK);
  else r.notes.push(`${CLAUDE_SKILL_LINK} exists and is not a link to ${target}; left as is`);
  return r;
}

export type InitOptions = {
  dir: string;
  name: string;
  summary: string;
  modules: Module[];
  langs: string[];
};

export function init(o: InitOptions): Result {
  const r = result();
  const root = resolve(o.dir);
  mkdirSync(root, { recursive: true });
  const multi = o.langs.length > 1;
  const cfg: ConfigFile = { name: o.name, langs: o.langs, modules: o.modules };
  if (existsSync(join(root, CONFIG_FILE))) r.skipped.push(CONFIG_FILE);
  else {
    writeConfigFile(root, cfg);
    r.written.push(CONFIG_FILE);
  }

  const vars = {
    name: o.name,
    summary: o.summary || "TODO(fill): one sentence on what this product does and for whom.",
    moduleList: o.modules.length
      ? o.modules.map(moduleLine).join("\n")
      : "- TODO(fill): one line per module; `agentdoc add module` adds them.",
    moduleRows: o.modules.length ? o.modules.map(moduleRow).join("\n") : "| TODO(fill) | | |",
    langRule: multi
      ? `Every document in \`docs/\` has one file per language: \`name.md\` in English, plus ${o.langs
          .slice(1)
          .map((l) => `\`name.${l}.md\``)
          .join(", ")}. Each version keeps the same headings, decision records and diagrams.\n\n`
      : "",
    agentsLang: multi ? " and are English only" : "",
  };
  writeNew(root, "AGENTS.md", render(rootAgentsTpl, vars), r);
  pointer(root, "", "CLAUDE.md", r);
  writeNew(root, "docs/AGENTS.md", render(docsAgentsTpl, vars), r);
  pointer(root, "docs", "CLAUDE.md", r);
  writeDoc(root, "docs/architecture.md", render(architectureTpl, vars), o.langs, r);
  writeDoc(root, "docs/design.md", designTpl, o.langs, r);
  writeDoc(root, "docs/testing.md", render(testingTpl, {}), o.langs, r);
  for (const m of o.modules) {
    writeNew(root, `${m.path}/AGENTS.md`, render(moduleAgentsTpl, { module: m.path }), r);
    pointer(root, m.path, "CLAUDE.md", r);
  }
  const sk = installSkill(root, skill);
  r.written.push(...sk.written);
  r.skipped.push(...sk.skipped);
  r.notes.push(...sk.notes);
  if (existsSync(join(root, "Makefile"))) r.notes.push("Makefile exists; left as is");
  else writeNew(root, "Makefile", makefileTpl, r);
  return r;
}

/** Insert a line at the end of the run of lines matching `isItem` inside a level-2 section; drop TODO placeholders there. */
function insertInSection(
  text: string,
  heading: string,
  line: string,
  isItem: (l: string) => boolean,
): string | undefined {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === `## ${heading}`);
  if (start === -1) return undefined;
  let end = lines.findIndex((l, i) => i > start && /^#{1,2} /.test(l));
  if (end === -1) end = lines.length;
  let last = -1;
  for (let i = start + 1; i < end; i++) if (isItem(lines[i] ?? "")) last = i;
  if (last === -1) return undefined;
  lines.splice(last + 1, 0, line);
  const placeholder = lines.findIndex(
    (l, i) => i > start && i < end + 1 && isItem(l) && /^[-|]\s*TODO\(fill\)/.test(l),
  );
  if (placeholder !== -1) lines.splice(placeholder, 1);
  return lines.join("\n");
}

function edit(
  root: string,
  rel: string,
  fn: (t: string) => string | undefined,
  r: Result,
  failNote: string,
) {
  const abs = join(root, rel);
  if (!existsSync(abs)) return void r.notes.push(`${rel} not found: ${failNote}`);
  const next = fn(readFileSync(abs, "utf8"));
  if (next === undefined) return void r.notes.push(`${rel}: ${failNote}`);
  writeFileSync(abs, next);
  r.written.push(rel);
}

export function addModule(root: string, path: string, stack?: string): Result {
  const r = result();
  const m: Module = { path: path.replace(/\/+$/, ""), stack };
  const cfg = loadConfig(root);
  if (existsSync(join(root, m.path, "AGENTS.md")))
    throw new Error(`${m.path}/AGENTS.md already exists`);
  writeNew(root, `${m.path}/AGENTS.md`, render(moduleAgentsTpl, { module: m.path }), r);
  pointer(root, m.path, "CLAUDE.md", r);

  const file = readConfigFile(root);
  const known = file.modules ?? openRepo(root).modules.map((p) => ({ path: p }));
  writeConfigFile(root, { ...file, modules: [...known.filter((k) => k.path !== m.path), m] });
  r.written.push(CONFIG_FILE);

  edit(
    root,
    "AGENTS.md",
    (t) => insertInSection(t, "Modules", moduleLine(m), (l) => l.startsWith("- ")),
    r,
    "no bullet list under ## Modules; add the routing line by hand",
  );
  const arch = "docs/architecture.md";
  for (const p of [arch, ...cfg.langs.slice(1).map((l) => mirrorPath(arch, l))]) {
    edit(
      root,
      p,
      (t) =>
        insertInSection(
          t,
          "Modules",
          moduleRow(m),
          (l) => l.startsWith("|") && !/^\|\s*(Module|---)/.test(l),
        ),
      r,
      "no table under ## Modules; add the module row by hand",
    );
  }
  return r;
}

function designDocs(root: string): string[] {
  const cfg = loadConfig(root);
  return [cfg.designDoc, ...cfg.langs.slice(1).map((l) => mirrorPath(cfg.designDoc, l))].filter(
    (p) => existsSync(join(root, p)),
  );
}

export function addDecision(
  root: string,
  title: string,
  insteadOf?: string,
): { id: number } & Result {
  const r = result();
  const docs = designDocs(root);
  const [primary] = docs;
  if (!primary) throw new Error(`${loadConfig(root).designDoc} not found; run agentdoc init`);
  const ids = [...decisionRecords(parseDoc(readFileSync(join(root, primary), "utf8"))).keys()];
  const id = ids.length ? Math.max(...ids) + 1 : 1;
  const record = render(decisionTpl, {
    id: String(id),
    title,
    insteadOf: insteadOf ?? "TODO(fill): main alternative",
  });
  for (const p of docs) {
    const abs = join(root, p);
    writeFileSync(abs, readFileSync(abs, "utf8").replace(/\n*$/, "\n\n") + record);
  }
  const ix = index(root, insteadOf ? { [id]: insteadOf } : {});
  r.written.push(...new Set([...docs, ...ix.written]));
  r.notes.push(...ix.notes);
  return { id, ...r };
}

/** Rebuild each design doc's decision table from its records, keeping existing "instead of" cells. */
export function index(root: string, insteadOf: Record<number, string> = {}): Result {
  const r = result();
  for (const p of designDocs(root)) {
    const abs = join(root, p);
    const text = readFileSync(abs, "utf8");
    const lines = text.split("\n");
    const header = lines.findIndex((l) => /^\|\s*ID\s*\|/.test(l));
    if (header === -1 || !/^\|\s*-+/.test(lines[header + 1] ?? "")) {
      r.notes.push(`${p}: no "| ID | ... |" table; nothing rebuilt`);
      continue;
    }
    let end = header + 2;
    const kept = new Map<number, string>();
    while (/^\|\s*D\d+\s*\|/.test(lines[end] ?? "")) {
      const cells = (lines[end] ?? "").split("|").map((c) => c.trim());
      kept.set(Number((cells[1] ?? "").slice(1)), cells[3] ?? "");
      end++;
    }
    const rows = [...decisionRecords(parseDoc(text))]
      .sort(([a], [b]) => a - b)
      .map(
        ([id, rec]) =>
          `| D${id} | ${rec.title} | ${insteadOf[id] ?? (kept.get(id) || "TODO(fill)")} |`,
      );
    lines.splice(header + 2, end - header - 2, ...rows);
    const next = lines.join("\n");
    if (next !== text) {
      writeFileSync(abs, next);
      r.written.push(p);
    }
  }
  return r;
}

/** Add a markdown doc with its language mirrors, or one HTML doc that a markdown doc must then route to. */
export function addDoc(root: string, name: string, html = false): Result {
  const r = result();
  const cfg = loadConfig(root);
  if (name === "callstacks" && !html) {
    const rel = `${cfg.docsDir}/callstacks.md`;
    writeDoc(root, rel, render(callstacksTpl, {}), cfg.langs, r);
    r.notes.push(
      `link ${rel} from the architecture doc and replace the example with a callstack fence`,
    );
    return r;
  }
  if (!/^[a-z0-9]+(-[a-z0-9]+)+$/.test(name))
    throw new Error("name must be kebab-case <module>-<topic>, such as backend-auth");
  const prefixes = new Set([
    "architecture",
    "design",
    "testing",
    ...openRepo(root).modules.map((m) => basename(m)),
  ]);
  const prefix = name.split("-")[0] ?? "";
  if (!prefixes.has(prefix))
    throw new Error(`prefix "${prefix}" is not a module; known: ${[...prefixes].join(", ")}`);
  const title = name.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
  if (html) {
    const rel = `${cfg.docsDir}/${name}.html`;
    writeNew(root, rel, render(docHtml, { title, name, lang: cfg.langs[0] ?? "en" }), r);
    r.notes.push(`cite ${rel} from a markdown doc; check reports an HTML doc nothing routes to`);
  } else writeDoc(root, `${cfg.docsDir}/${name}.md`, render(docTpl, { title }), cfg.langs, r);
  return r;
}

export function addModel(root: string, name: string): Result {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) {
    throw new Error(
      "use a TLA+ module name like JobFlow (letters, digits and underscores, starting with a letter)",
    );
  }
  const r = result();
  const { docsDir } = loadConfig(root);
  const base = join(docsDir, "models", name);
  if (relative(root, resolve(root, base)).startsWith(".."))
    throw new Error("model must be inside the project");
  const paths = [base + ".tla", base + ".cfg"];
  // Never pair an existing custom module with an unrelated sample configuration.
  r.skipped = paths.filter((path) => existsSync(join(root, path)));
  if (r.skipped.length) {
    if (r.skipped.length === 1) r.notes.push("incomplete model pair left unchanged");
    return r;
  }
  writeNew(root, base + ".tla", render(modelTpl, { name }), r);
  writeNew(root, base + ".cfg", modelConfig, r);
  const arch = join(docsDir, "architecture.md");
  const block = [
    "```flow",
    `model ${name}`,
    "pending Queued",
    "pending Running",
    "pending Done",
    "```",
  ].join("\n");
  edit(
    root,
    arch,
    (text) => text.trimEnd() + "\n\n" + block + "\n",
    r,
    `place this fence in a Markdown doc:\n${block}`,
  );
  r.notes.push(
    'replace pending rows with handled <Predicate> at <file> "text" or skipped <Predicate> "reason", then run agentdoc check',
  );
  return r;
}

export function intake(root: string, spec: string): Result {
  const r = result();
  const cfg = loadConfig(root);
  const abs = resolve(spec);
  if (!existsSync(abs)) throw new Error(`spec not found: ${spec}`);
  const specPath = relative(root, abs);
  writeDoc(
    root,
    `${cfg.docsDir}/design-conflicts.md`,
    render(conflictsTpl, { specName: basename(abs), specPath }),
    cfg.langs,
    r,
  );
  if (r.skipped.length) r.notes.push("design-conflicts.md exists; left as is");
  return r;
}
