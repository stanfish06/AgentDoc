import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { discover, formatCandidates } from "../src/discover.ts";
import { openRepo } from "../src/repo.ts";
import { FIXTURE, copyTree, tempDir } from "./helpers.ts";

test("discovery joins live clauses to their decision records and explicitly dependent sections", () => {
  const root = copyTree(FIXTURE);
  writeFileSync(
    join(root, "docs/choices.md"),
    `## D1. Retired writer
Old text.
~~~claim
decision D1
  infer writer(web)
  at retired.ts
~~~
## D2. Single writer
Writes go through one API.
~~~claim
decision D2
  replaces D1
  infer writer(backend)
  require request(?r) => authorized(?r)
  forbid writer(web)
  at backend/src/main/java/App.java "class"
~~~
## D3. Archive
Read the archived data as needed.
`,
  );
  writeFileSync(
    join(root, "docs/architecture.md"),
    `## Storage
~~~claim
fun writer() -> value
fun request() -> name
fun unrelated() -> name
fun authorized(id) -> name
section "Storage"
  depends D2
  conclude writer(backend)
  at web/src/routes/index.tsx
section "Storage"
  depends D3
  at archive.ts
~~~
`,
  );
  writeFileSync(
    join(root, "docs/other.md"),
    `## Storage
~~~claim
section "Storage"
  depends D3
  at elsewhere.ts
~~~
`,
  );
  writeFileSync(
    join(root, "docs/choices.zh.md"),
    `~~~claim
decision D4
  replaces D2
~~~`,
  );
  const report = discover(openRepo(root, { designDoc: "docs/choices.md" }));
  const ds = report.candidates.filter((c) => c.kind === "decision");
  expect(ds.map((c) => c.id)).toEqual(["D2", "D3"]);
  const writer = ds[0]!;
  expect(writer.passage).toBe("Writes go through one API.");
  expect(writer.claim?.infer[0]?.head).toEqual({ pred: "writer", args: [{ c: "backend" }] });
  expect(writer.claim?.require[0]?.head.pred).toBe("authorized");
  expect(writer.claim?.forbid[0]?.args).toEqual([{ c: "web" }]);
  expect(writer.sections.map((s) => s.file)).toEqual(["docs/architecture.md"]);
  expect(writer.anchors.map((a) => a.path).sort()).toEqual([
    "backend/src/main/java/App.java",
    "web/src/routes/index.tsx",
  ]);
  expect(writer.funs.map((f) => f.pred)).toEqual(["writer", "request"]);
  expect(ds[1]?.passage).toBe("Read the archived data as needed.");
  expect(ds[1]?.claim).toBeUndefined();
  const md = formatCandidates(report);
  expect(md).toContain("Writes go through one API.");
  expect(md).toContain("require request(?r) => authorized(?r)");
  expect(md).not.toContain("~~~claim");
  expect(md).not.toContain("retired.ts");
});

test("flow candidates keep source dispositions separate and exclude invalid handlers and unfinished fences", () => {
  const root = tempDir();
  writeFileSync(join(root, "worker.ts"), "function retry() {}");
  writeFileSync(
    join(root, "states.md"),
    `~~~flow
model Job
handled Retry at worker.ts "retry"
handled Done at worker.ts "finish"
skipped Idle "The scheduler waits"
pending Unhandled
~~~
~~~flow
model Incomplete
handled InProgress at worker.ts
`,
  );
  const report = discover(openRepo(root));
  expect(report.candidates).toHaveLength(1);
  const [flow] = report.candidates;
  expect(flow).toMatchObject({ kind: "flow", title: "Job", file: "states.md", line: 1 });
  if (flow?.kind !== "flow") throw new Error("missing Job");
  expect(flow.dispositions).toEqual([
    { kind: "handled", predicate: "Retry", path: "worker.ts", file: "states.md", line: 3 },
    {
      kind: "skipped",
      predicate: "Idle",
      reason: "The scheduler waits",
      file: "states.md",
      line: 5,
    },
  ]);
  const md = formatCandidates(report);
  expect(md).toContain("The scheduler waits");
  expect(md).not.toContain("~~~flow");
});

test("primary testing sections and module rules retain prose, excluding scaffolding and fenced examples", () => {
  const root = copyTree(FIXTURE);
  writeFileSync(
    join(root, "web/AGENTS.md"),
    `## Layout
Do not copy this.
## Rules
- Replay requests offline.
~~~trait
example
~~~
`,
  );
  writeFileSync(join(root, "backend/AGENTS.md"), "## Rules\n- TODO(fill)");
  const repo = openRepo(root);
  const report = discover(repo);
  const practices = report.candidates.filter(
    (c) => c.kind === "testing" || c.kind === "module-rule",
  );
  expect(practices.map((c) => c.id)).toEqual([
    "docs/testing.md#layers",
    "docs/testing.md#rules",
    "web/AGENTS.md#rules",
  ]);
  expect(practices[2]).toMatchObject({ passage: "- Replay requests offline.", line: 3 });
  expect(formatCandidates(report)).not.toContain("~~~trait");
  expect(discover(repo)).toEqual(report);
});
