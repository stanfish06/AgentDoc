import { Schema } from "effect";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { renderAdoption, validateBindings } from "./adoption.ts";
import { checkReport } from "./check.ts";
import { parseDoc, sectionText } from "./md.ts";
import { decisionRecords, decisionRows } from "./refs.ts";
import type { Repo } from "./repo.ts";
import { decodeCatalog, selectTraits, type Catalog } from "./trait.ts";
import { walk } from "./walk.ts";

const ledger = "agentdoc.adoptions.json";
const hash = (data: unknown) =>
  createHash("sha256")
    .update(
      JSON.stringify(data, (_key, value: unknown) =>
        value && typeof value === "object" && !Array.isArray(value)
          ? Object.fromEntries(
              Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
            )
          : value,
      ),
    )
    .digest("hex");
const Binding = Schema.Struct({
  id: Schema.String,
  bindings: Schema.Record(Schema.String, Schema.String),
});
const Plan = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  target: Schema.String,
  baseDigest: Schema.String,
  selected: Schema.Array(Binding),
  catalog: Schema.Unknown,
});
const RecordOfAdoption = Schema.Struct({
  ...Binding.fields,
  version: Schema.Number,
  repository: Schema.String,
  revision: Schema.String,
  decision: Schema.String,
  section: Schema.String,
  traitDigest: Schema.String,
  localDigest: Schema.String,
});
const Ledger = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  adoptions: Schema.Array(RecordOfAdoption),
});
type Entry = typeof RecordOfAdoption.Type;
const strict = { onExcessProperty: "error" } as const;

// Only ordinary files under the target root may be replaced. Never follow a
// symlink, including a symlink in a configured docs directory.
function snapshot(repo: Repo) {
  const { designDoc, docsDir, langs } = repo.cfg;
  const paths = [designDoc, join(docsDir, "architecture.md")].flatMap((p) => [
    p,
    ...langs.slice(1).map((l) => p.replace(/\.md$/, "." + l + ".md")),
  ]);
  const files = new Map<string, string>();
  const root = realpathSync(repo.root);
  for (const file of [...paths, ledger]) {
    const path = join(root, file);
    const st = lstatSync(path, { throwIfNoEntry: false });
    if (file === ledger && !st) continue;
    if (!st) throw new Error(`missing ${file}. Run agentdoc init first`);
    if (
      !st.isFile() ||
      relative(root, realpathSync(path)) !== file ||
      file.startsWith("..") ||
      (file !== ledger && (!file.endsWith(".md") || !repo.files.includes(file))) ||
      files.has(file)
    )
      throw new Error(`unsafe or duplicate adoption target: ${file}`);
    const content = readFileSync(path, "utf8");
    files.set(file, content);
  }
  const entries = files.has(ledger)
    ? Schema.decodeUnknownSync(Ledger)(JSON.parse(files.get(ledger)!), strict).adoptions
    : [];
  return { files, entries, baseDigest: hash([repo.cfg, ...files]) };
}

export function makePlan(repo: Repo, catalog: Catalog, ids: string[], bind: string[]) {
  const traits = selectTraits(catalog.traits, ids);
  const { entries, baseDigest } = snapshot(repo);
  const selected = traits.map((t) => {
    const prior = entries.find((e) => e.id === t.id && e.repository === catalog.source.repository);
    return {
      id: t.id,
      bindings: Object.fromEntries(Object.keys(t.inputs).map((k) => [k, prior?.bindings[k] ?? ""])),
    };
  });
  for (const assignment of bind) {
    const eq = assignment.indexOf("=");
    if (eq < 1 || eq === assignment.length - 1) throw new Error("expected --bind [ID:]INPUT=VALUE");
    const key = assignment.slice(0, eq);
    const matches = selected.flatMap((s) =>
      Object.keys(s.bindings)
        .filter((k) => k === key || s.id + ":" + k === key)
        .map((k) => ({ s, k })),
    );
    if (matches.length !== 1)
      throw new Error(`unknown or ambiguous input ${key}. Use ID:INPUT=VALUE`);
    matches[0]!.s.bindings[matches[0]!.k] = assignment.slice(eq + 1);
  }
  return {
    schemaVersion: 1,
    target: repo.cfg.name,
    baseDigest,
    selected,
    catalog: { ...catalog, traits },
  };
}

function localDigest(repo: Repo, files: Map<string, string>, decision: string, section: string) {
  const parts = [];
  for (const [file, text] of files) {
    if (file === ledger) continue;
    const doc = parseDoc(text);
    const isDesign =
      file === repo.cfg.designDoc ||
      repo.cfg.langs
        .slice(1)
        .some((l) => file === repo.cfg.designDoc.replace(/\.md$/, "." + l + ".md"));
    const h = isDesign
      ? decisionRecords(doc).get(Number(decision.slice(1)))?.heading
      : doc.headings.find((h) => h.text === section);
    if (!h)
      throw new Error(`adoption changed: missing ${isDesign ? decision : section} in ${file}`);
    const row = isDesign ? decisionRows(doc).find((r) => "D" + r.id === decision)?.raw : undefined;
    parts.push([file, row, sectionText(doc, h).trimEnd()]);
  }
  return hash(parts.sort(([a], [b]) => String(a).localeCompare(String(b))));
}

export function adopt(repo: Repo, input: unknown, apply: boolean, java: boolean) {
  const plan = Schema.decodeUnknownSync(Plan)(input, strict);
  if (plan.target !== repo.cfg.name) throw new Error("plan belongs to another project");
  const catalog = decodeCatalog(plan.catalog);
  const { files, entries, baseDigest } = snapshot(repo);
  if (
    !plan.selected.length ||
    new Set(plan.selected.map((s) => s.id)).size !== plan.selected.length
  )
    throw new Error("expected distinct selected traits");
  const selected = selectTraits(
    catalog.traits,
    plan.selected.map((s) => s.id),
  );
  const pending = [];
  const local = new Map<string, { decision: string; claim: boolean }>();
  const unchanged: string[] = [];
  let next = Math.max(0, ...decisionRecords(repo.doc(repo.cfg.designDoc)).keys()) + 1;
  for (const trait of selected) {
    const binding = plan.selected.find((b) => b.id === trait.id);
    if (!binding) throw new Error("missing required trait in plan: " + trait.id);
    const bindings = { ...binding.bindings };
    const prior = entries.find((e) => e.id === trait.id);
    const decision = prior?.decision ?? "D" + next++;
    // selectTraits emits each prerequisite before the traits that use it.
    local.set(trait.id, { decision, claim: trait.check.kind === "claim" });
    if (prior) {
      if (
        prior.repository !== catalog.source.repository ||
        prior.traitDigest !== hash(trait) ||
        hash(prior.bindings) !== hash(bindings)
      )
        throw new Error(
          `${trait.id} already adopted as ${prior.decision}. Review changed source or bindings before updating`,
        );
      if (prior.localDigest !== localDigest(repo, files, prior.decision, prior.section))
        throw new Error(
          `${trait.id} has local edits in ${prior.decision} or ${prior.section}. Review before updating`,
        );
      validateBindings(repo, { trait, bindings });
      unchanged.push(trait.id);
    } else
      pending.push({
        trait,
        bindings,
        decision,
        section: trait.title,
        prerequisites: trait.requires.map((id) => local.get(id)!),
      });
  }
  if (pending.length && baseDigest !== plan.baseDigest)
    throw new Error("stale plan: target documents changed. Generate a fresh plan");
  const proposed = renderAdoption(repo, pending);
  const docs = new Map([...proposed].map(([file, text]) => [file, parseDoc(text)]));
  const overlay: Repo = { ...repo, doc: (file) => docs.get(file) ?? repo.doc(file) };
  const { findings, flowFindings, claims } = checkReport(overlay, java);
  // Adoption never runs project proof code. Report that omission alongside the
  // project tests the recipient must run, but still block broken proof anchors.
  const blocking = findings.filter(
    (f) => f.severity === "error" && f.rule !== "todo" && f.rule !== "math-unchecked",
  );
  // A silenced conflict or missing solver must not count as verification.
  const hasClaim = selected.some((t) => t.check.kind === "claim");
  const hasFlow = selected.some((t) => t.check.kind === "flow");
  for (const f of [...(hasClaim ? claims : []), ...(hasFlow ? flowFindings : [])])
    if (!blocking.some((b) => b.file === f.file && b.line === f.line && b.message === f.message))
      blocking.push(f);
  if (blocking.length)
    throw new Error(blocking.map((f) => `${f.file}:${f.line} ${f.rule} ${f.message}`).join("\n"));
  const over = walk(overlay).filter((r) => r.over);
  if (over.length) throw new Error("route budget exceeded: " + over.map((r) => r.entry).join(", "));
  const warnings = findings.map((f) => `${f.file}:${f.line} ${f.message}`);
  for (const trait of selected)
    if (trait.check.kind === "project-test")
      warnings.push(`${trait.id}: run the local project test separately`);
  if (!pending.length) return { unchanged, changes: [], warnings, applied: false };
  const records: Entry[] = pending.map(({ trait, bindings, decision, section }) => ({
    ...catalog.source,
    id: trait.id,
    version: trait.version,
    bindings,
    decision,
    section,
    traitDigest: hash(trait),
    localDigest: localDigest(repo, proposed, decision, section),
  }));
  proposed.set(
    ledger,
    JSON.stringify({ schemaVersion: 1, adoptions: [...entries, ...records] }, null, 2) + "\n",
  );
  const changes = [...proposed].map(([file, after]) => ({
    file,
    before: files.get(file) ?? "",
    after,
  }));
  if (apply) {
    if (snapshot(repo).baseDigest !== baseDigest)
      throw new Error("target changed during verification");
    commitFiles(repo.root, files, proposed);
  }
  return { unchanged, changes, warnings, applied: apply };
}

// Stage beside each destination for atomic renames. Restore already replaced
// documents if a later rename fails. The new provenance file is written last.
function commitFiles(root: string, files: Map<string, string>, proposed: Map<string, string>) {
  const staged = new Map<string, string>();
  const done: string[] = [];
  try {
    for (const [file, text] of proposed) {
      if (!files.has(file) && file !== ledger) throw new Error("unexpected adoption path: " + file);
      const path = join(root, file);
      const temp = path + "." + randomUUID() + ".tmp";
      staged.set(file, temp);
      writeFileSync(temp, text, {
        flag: "wx",
        mode: lstatSync(path, { throwIfNoEntry: false })?.mode,
      });
    }
    for (const [file, temp] of staged) {
      renameSync(temp, join(root, file));
      done.push(file);
    }
  } catch (error) {
    for (const file of done.reverse()) writeFileSync(join(root, file), files.get(file)!);
    throw error;
  } finally {
    for (const temp of staged.values()) rmSync(temp, { force: true });
  }
}

// Adoption only appends records/sections and updates the decision table.
// Report the differing spans with line numbers, including any removals.
export function previewChanges(result: ReturnType<typeof adopt>): string {
  const out = result.unchanged.map((id) => "unchanged  " + id);
  for (const { file, before, after } of result.changes) {
    if (result.applied) {
      out.push("wrote  " + file);
      continue;
    }
    const old = before ? before.replace(/\n$/, "").split("\n") : [],
      next = after.replace(/\n$/, "").split("\n");
    let start = 0;
    while (start < old.length && old[start] === next[start]) start++;
    let i = start,
      j = start;
    out.push("--- " + file, "+++ " + file);
    while (i < old.length || j < next.length) {
      if (i < old.length && old[i] === next[j]) {
        i++;
        j++;
        continue;
      }
      const from = i,
        to = j;
      // A new table row precedes the next original line. Preserve the rest
      // of the file as context even if the table was reformatted.
      while (i < old.length && next.indexOf(old[i]!, j) === -1) i++;
      if (i === old.length) j = next.length;
      else j = next.indexOf(old[i]!, j);
      out.push(
        `@@ -${from + Number(i > from)},${i - from} +${to + Number(j > to)},${j - to} @@`,
        ...old.slice(from, i).map((l) => "-" + l),
        ...next.slice(to, j).map((l) => "+" + l),
      );
    }
  }
  out.push(...result.warnings.map((w) => "note  " + w));
  return out.join("\n");
}
