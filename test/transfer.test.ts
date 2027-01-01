import { expect, test } from "bun:test";
import {
  appendFileSync,
  existsSync,
  readFileSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { adopt, makePlan } from "../src/adopt.ts";
import { distill } from "../src/distill.ts";
import { openRepo } from "../src/repo.ts";
import { decodeCatalog } from "../src/trait.ts";
import { copyTree, FIXTURE, replaceIn, tempDir } from "./helpers.ts";

const source = join(import.meta.dir, "..");
const cli = (cwd: string, ...args: string[]) => {
  const p = Bun.spawnSync([process.execPath, join(source, "src/cli.ts"), ...args], { cwd });
  return { status: p.exitCode, output: p.stdout.toString(), error: p.stderr.toString() };
};
const id = "storage/single-writer";
const bindings = ["writer=writer", "resource=inventory", "owner=stock_service"];
const catalog = distill(openRepo(source), [id]);
const read = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");

test("adoption reports deferred math, never executes proofs and blocks stale entries", () => {
  const dir = copyTree(FIXTURE);
  replaceIn(
    dir,
    "agentdoc.json",
    '"name": "mini"',
    '"name": "mini", "rules":{"math-unchecked":"error"}',
  );
  const entry = "web/src/routes/index.tsx";
  writeFileSync(join(dir, entry), "export function count() { return 1; }");
  appendFileSync(
    join(dir, "docs/architecture.md"),
    [
      "",
      "~~~math",
      "algorithm Count",
      `  at ${entry} "count"`,
      "",
      '  #eval IO.FS.writeFile "ran" "yes"',
      "  theorem unit : 1 = 1 := rfl",
      "~~~",
      "",
    ].join("\n"),
  );
  const plan = makePlan(openRepo(dir), catalog, [id], bindings);
  expect(adopt(openRepo(dir), plan, false, true).warnings.join("\n")).toContain("check --math");
  expect(adopt(openRepo(dir), plan, true, true).applied).toBe(true);
  expect(existsSync(join(dir, "ran"))).toBe(false);
  replaceIn(dir, entry, "count", "renamed");
  expect(() => adopt(openRepo(dir), plan, false, true)).toThrow("math-at");
});

test("the real catalog transfers only selected rules through the CLI and preserves local decisions", () => {
  const dir = copyTree(FIXTURE);
  const exported = cli(source, "distill", "--json");
  expect(exported.status).toBe(0);
  const all = decodeCatalog(JSON.parse(exported.output));
  expect(all.traits.length).toBeGreaterThan(1);
  expect(cli(source, "distill", "--select", id).output).toContain(catalog.traits[0]!.title);
  expect(
    JSON.parse(cli(source, "distill", "--discover", "--json").output).candidates.some(
      (c: { id: string }) => c.id === "D5",
    ),
  ).toBe(true);
  writeFileSync(join(dir, "bundle.json"), exported.output);
  const select = ["adopt", "bundle.json", "--select", id, "--json"];
  const bare = cli(dir, ...select);
  expect(JSON.parse(bare.output).selected[0].bindings.owner).toBe("");
  const generated = cli(dir, ...select, ...bindings.flatMap((b) => ["--bind", b]));
  expect(generated.status).toBe(0);
  expect(JSON.parse(generated.output).catalog.traits).toEqual(catalog.traits);
  writeFileSync(join(dir, "plan.json"), generated.output);
  const args = ["adopt", "--plan", "plan.json"];
  const design = read(dir, "docs/design.md");
  const preview = cli(dir, ...args);
  expect(preview.status).toBe(0);
  expect(preview.output).toContain("+  infer writer(inventory, stock_service)");
  expect(read(dir, "docs/design.md")).toBe(design);
  expect(existsSync(join(dir, "agentdoc.adoptions.json"))).toBe(false);
  const applied = cli(dir, ...args, "--apply");
  expect(applied.status).toBe(0);
  expect(read(dir, "docs/design.md")).toContain("## D1. The backend");
  expect(read(dir, "docs/design.md")).toContain("## D4. " + catalog.traits[0]!.title);
  expect(read(dir, "docs/design.zh.md")).toContain("## D4.");
  expect(read(dir, "docs/architecture.md")).toContain("depends D4");
  expect(cli(dir, "check", "--walk").status).toBe(0);
  const again = cli(dir, ...args, "--apply");
  expect(again.output).toContain("unchanged  " + id);
  expect(again.status).toBe(0);
}, 15000);

test("conflicting local facts block writes even if conflict is silenced", () => {
  const root = copyTree(FIXTURE);
  appendFileSync(
    join(root, "docs/architecture.md"),
    '\n```claim\nsection "Storage"\n  fact writer(inventory, importer)\n```\n',
  );
  replaceIn(root, "agentdoc.json", '"name": "mini"', '"name": "mini", "rules":{"conflict":"off"}');
  const repo = openRepo(root);
  const plan = makePlan(repo, catalog, [id], bindings);
  const before = read(root, "docs/design.md");
  expect(() => adopt(repo, plan, true, true)).toThrow("conflict: writer(inventory)");
  expect(read(root, "docs/design.md")).toBe(before);
  expect(existsSync(join(root, "agentdoc.adoptions.json"))).toBe(false);
});

test("adoption rejects unbound inputs, substitutions, stale plans, symlinks and changed records", () => {
  const root = copyTree(FIXTURE);
  const target = () => openRepo(root);
  const blank = makePlan(target(), catalog, [id], []);
  expect(() => adopt(target(), blank, true, true)).toThrow("missing binding");
  const plan = makePlan(target(), catalog, [id], bindings);
  expect(() => adopt(target(), { ...plan, target: "wrong" }, true, true)).toThrow(
    "another project",
  );
  expect(() => adopt(target(), { ...plan, exe: "unexpected" }, true, true)).toThrow();
  appendFileSync(join(root, "docs/design.md"), "\n");
  expect(() => adopt(target(), plan, true, true)).toThrow("stale plan");
  const fresh = makePlan(target(), catalog, [id], bindings);
  adopt(target(), fresh, true, true);
  const reordered = makePlan(target(), catalog, [id], bindings);
  reordered.selected[0]!.bindings = Object.fromEntries(
    Object.entries(reordered.selected[0]!.bindings).reverse(),
  );
  expect(adopt(target(), reordered, true, true).changes).toHaveLength(0);
  const updated = { ...catalog, traits: [{ ...catalog.traits[0]!, version: 2 }] };
  expect(() => adopt(target(), makePlan(target(), updated, [id], bindings), true, true)).toThrow(
    "changed source",
  );
  appendFileSync(join(root, "docs/architecture.md"), "Changed the ownership rule locally.\n");
  expect(() => adopt(target(), fresh, true, true)).toThrow("local edits");
  const design = join(root, "docs/design.md");
  renameSync(design, design + ".saved");
  symlinkSync("design.md.saved", design);
  expect(() => makePlan(target(), catalog, [id], bindings)).toThrow("unsafe");
});

test("a new project can adopt a rule before its other scaffold sections are filled", () => {
  const root = tempDir();
  expect(cli(root, "init", "--name", "Store", "--module", "db=Go", "--yes").status).toBe(0);
  const repo = openRepo(root);
  const plan = makePlan(repo, catalog, [id], bindings);
  const result = adopt(repo, plan, true, true);
  expect(result.applied).toBe(true);
  expect(result.warnings.some((w) => w.includes("unfilled"))).toBe(true);
  expect(read(root, "docs/design.md")).toContain("decision D1");
});

test("a dependent transfer rechecks the evidence of prior adoptions", () => {
  const root = copyTree(FIXTURE);
  const project = distill(openRepo(source), ["cli/command-coverage"]).traits[0]!;
  const bundle = {
    ...catalog,
    traits: [project, { ...catalog.traits[0]!, requires: [project.id] }],
  };
  const paths = [
    "commandInventory=backend/src/main/java/App.java",
    "invocationCases=web/src/routes/index.tsx",
  ];
  const repo = () => openRepo(root);
  const first = makePlan(repo(), bundle, [project.id], paths);
  expect(adopt(repo(), first, true, true).warnings.join("\n")).toContain(
    "run the local project test",
  );
  const second = makePlan(repo(), bundle, [id], bindings);
  expect(second.selected.map((s) => s.id)).toEqual([project.id, id]);
  expect(adopt(repo(), second, true, true).unchanged).toEqual([project.id]);
  expect(adopt(repo(), second, true, true).changes).toEqual([]);
  const path = join(root, "web/src/routes/index.tsx");
  renameSync(path, path + ".moved");
  expect(() => adopt(repo(), second, true, true)).toThrow("local file");
});

test("a conclusion can rely on a prerequisite's local decision without importing source facts", () => {
  const root = copyTree(FIXTURE);
  const writer = catalog.traits[0]!;
  const conclusion = {
    ...writer,
    id: "storage/consumer",
    title: "Use the assigned write owner",
    requires: [writer.id],
    check: {
      kind: "claim",
      declarations: [],
      infer: [],
      conclude: [{ predicateInput: "writer", argsFrom: ["resource", "owner"] }],
    },
  };
  const bundle = decodeCatalog({ ...catalog, traits: [conclusion, writer] });
  const args = [writer.id, conclusion.id].flatMap((key) => bindings.map((b) => key + ":" + b));
  const repo = openRepo(root);
  const plan = makePlan(repo, bundle, [conclusion.id], args);
  expect(plan.selected.map((s) => s.id)).toEqual([writer.id, conclusion.id]);
  expect(adopt(repo, plan, true, true).applied).toBe(true);
  expect(read(root, "docs/architecture.md")).toContain("depends D5\n  depends D4");
});

test("an unavailable model checker cannot authorize a workflow transfer", () => {
  const root = copyTree(FIXTURE);
  expect(cli(root, "add", "model", "Job").status).toBe(0);
  replaceIn(
    root,
    "docs/architecture.md",
    "pending Queued",
    'skipped Queued "Waiting for a worker"',
  );
  replaceIn(root, "docs/architecture.md", "pending Running", 'skipped Running "Owned by a worker"');
  replaceIn(root, "docs/architecture.md", "pending Done", 'skipped Done "Terminal state"');
  const ids = ["workflow/reachable-coverage"];
  const repo = openRepo(root);
  const plan = makePlan(repo, distill(openRepo(source), ids), ids, [
    "model=Job",
    "dispositions=Job",
  ]);
  expect(() => adopt(repo, plan, true, false)).toThrow("tlc-unchecked");
  expect(existsSync(join(root, "agentdoc.adoptions.json"))).toBe(false);
});

test("apply cannot silently fall back to a parent project", () => {
  const root = copyTree(FIXTURE);
  const plan = makePlan(openRepo(root), catalog, [id], bindings);
  const file = join(root, "plan.json");
  writeFileSync(file, JSON.stringify(plan));
  const child = join(root, "web");
  const before = read(root, "docs/design.md");
  const args = ["adopt", "--plan", file];
  expect(cli(child, ...args).output).toContain("Target " + realpathSync(root));
  const refused = cli(child, ...args, "--apply");
  expect(refused.status).toBe(2);
  expect(refused.error).toContain("parent project");
  expect(read(root, "docs/design.md")).toBe(before);
  expect(cli(child, ...args, "--apply", "--dir", root).status).toBe(0);
});
