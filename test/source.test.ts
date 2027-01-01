import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { openRepo } from "../src/repo.ts";
import { isSource, sourceGraph, type SourceGraph } from "../src/source.ts";
import { tempDir } from "./helpers.ts";

function graphOf(files: Record<string, string>, roots = ["main.ts"]) {
  const dir = tempDir();
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
  return sourceGraph(openRepo(dir), roots);
}

function targets(graph: SourceGraph, name: string) {
  const matches = graph.nodes.get(name);
  expect(matches?.length).toBe(1);
  const id = matches![0]!.id;
  return graph.edges.filter((e) => e.from === id).map((e) => e.to);
}

test("follow imports, re-exports and aliases through project-local JS and TS", () => {
  const graph = graphOf({
    "main.ts": `import { process as run } from "./barrel.js";
import * as lib from "./lib.js";
const alias = run;
export function start() { alias(); run(); lib.finish() }`,
    "barrel.ts": 'export { default as process } from "./view.jsx";',
    "view.jsx": `import { finish } from "./lib.js";
export default function render() { finish(); return <div /> }`,
    "lib.js": "export const finish = () => 42",
    "unused.ts": "function unused() {}",
  });
  expect(graph.errors).toEqual([]);
  const finish = graph.nodes.get("lib.js#finish")![0]!;
  const render = graph.nodes.get("view.jsx#render")![0]!;
  expect(targets(graph, "main.ts#start")).toEqual([render.id, finish.id]);
  expect(targets(graph, "view.jsx#render")).toEqual([finish.id]);
  expect(finish.signature).toBe("export const finish = () =>");
  expect(render).toMatchObject({ line: 2, signature: "export default function render()" });
  expect(graph.nodes.has("unused.ts#unused")).toBe(false);
});

test("comments, strings, parameter types and uninvoked closures do not supply a caller edge", () => {
  const graph = graphOf({
    "main.ts": `function work() { return work() }
function entry(candidate: typeof work) {
  // function phantom() { work() }
  const text = "work()";
  const nested = () => work();
  [1].map(() => work());
  candidate();
}
function shadow(work: () => void) { work() }
function receiver(obj: { work(): void }) { obj.work() }
function other() { const work = () => 42; work() }`,
  });
  expect(graph.nodes.has("main.ts#phantom")).toBe(false);
  const [real, shadow] = graph.nodes.get("main.ts#work")!;
  expect(real?.id).not.toBe(shadow?.id);
  expect(graph.nodes.get("main.ts#entry")![0]!.signature).toBe(
    "function entry(candidate: typeof work)",
  );
  for (const name of ["entry", "shadow", "receiver"])
    expect(targets(graph, "main.ts#" + name)).toEqual([]);
  expect(targets(graph, "main.ts#other")).toEqual([shadow!.id]);
  expect(targets(graph, "main.ts#nested")).toEqual([real!.id]);
  expect(graph.edges).toContainEqual({ from: real!.id, to: real!.id });
});

test("qualified class and object members resolve to their implementation", () => {
  const graph = graphOf({
    "main.ts": `class Codec {
  constructor() {}
  run() { return this.read() }
  read = () => api.read()
}
const api = { read() { return 2 } }
export const main = () => new Codec().run()`,
  });
  const id = (name: string) => graph.nodes.get("main.ts#" + name)![0]!.id;
  expect(targets(graph, "main.ts#main").sort()).toEqual(
    [id("Codec.constructor"), id("Codec.run")].sort(),
  );
  expect(targets(graph, "main.ts#Codec.run")).toEqual([id("Codec.read")]);
  expect(targets(graph, "main.ts#Codec.read")).toEqual([id("api.read")]);
});

test("an import selects its own implementation even with two same-named targets", () => {
  const graph = graphOf(
    {
      "main.ts": 'import { run } from "./right.ts"; export function exec(){ run() }',
      "left.ts": "export function run() {}",
      "right.ts": "export function run() {}",
    },
    ["main.ts", "left.ts"],
  );
  expect(targets(graph, "main.ts#exec")).toEqual([graph.nodes.get("right.ts#run")![0]!.id]);
  expect(graph.nodes.has("left.ts#run")).toBe(true);
});

test("a syntax error in a transitive dependency invalidates its recovered declarations", () => {
  const graph = graphOf({
    "main.ts": 'import { run } from "./middle"; export function exec() { run() }',
    "middle.ts": 'import { broken } from "./leaf"; export function run() { broken() }',
    "leaf.ts": "export function broken() {\n  return (1 + );\n}",
    "unrelated.ts": "export function unfinished(",
  });
  expect(graph.errors).toHaveLength(1);
  expect(graph.errors[0]).toMatchObject({ file: "leaf.ts", line: 2 });
  expect(graph.errors[0]!.message.length).toBeGreaterThan(0);
  expect(graph.nodes.has("leaf.ts#broken")).toBe(false);
  expect(targets(graph, "middle.ts#run")).toEqual([]);
});

test("the scan bounds imports and excludes declaration files", () => {
  for (const ext of ["ts", "tsx", "mts", "cts", "js", "jsx", "cjs", "mjs"])
    expect(isSource("m." + ext)).toBe(true);
  for (const ext of ["d.ts", "d.mts", "d.cts", "md", "json"])
    expect(isSource("m." + ext)).toBe(false);
  const dir = tempDir();
  writeFileSync(
    join(dir, "main.ts"),
    'import { absent } from "./absent"; function start() { absent() }',
  );
  const repo = openRepo(dir);
  writeFileSync(join(dir, "absent.ts"), "export function absent() {}");
  const graph = sourceGraph(repo, ["main.ts", "absent.ts"]);
  expect([...graph.nodes.keys()]).toEqual(["main.ts#start"]);
  expect(graph.edges).toEqual([]);
});

test("recover the claim checker path from AgentDoc itself", () => {
  const graph = sourceGraph(openRepo(join(import.meta.dir, "..")), ["src/check.ts"]);
  expect(graph.errors).toEqual([]);
  const checkClaims = graph.nodes.get("src/claim.ts#checkClaims")![0]!;
  expect(targets(graph, "src/check.ts#checkReport")).toContain(checkClaims.id);
  expect(targets(graph, "src/claim.ts#checkClaims")).toContain(
    graph.nodes.get("src/claim.ts#runLean")![0]!.id,
  );
});

test("recognize literal property calls and skip imports erased at runtime", () => {
  const graph = graphOf({
    "main.ts": `import type { erased } from "./lib";
import { live } from "./lib";
const api = { live, go: live };
export function start() { erased(); api["live"](); }
export function second() { api.go(); }
export function dynamic(key: string) { api[key](); }`,
    "lib.ts": "export function live() {} export function erased() {}",
  });
  const live = graph.nodes.get("lib.ts#live")![0]!.id;
  expect(targets(graph, "main.ts#start")).toEqual([live]);
  expect(targets(graph, "main.ts#second")).toEqual([live]);
  expect(targets(graph, "main.ts#dynamic")).toEqual([]);
});
