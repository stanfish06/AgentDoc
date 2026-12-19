import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { docMap, formatMap } from "../src/map.ts";
import { openRepo } from "../src/repo.ts";
import { FIXTURE, copyTree } from "./helpers.ts";

const mapOf = (dir: string, min?: number) =>
  docMap(openRepo(dir, min === undefined ? {} : { mapMinPinned: min }));

function append(dir: string, rel: string, text: string) {
  const p = join(dir, rel);
  writeFileSync(p, readFileSync(p, "utf8") + text);
}

test("folder pointers route files; nothing pinned warns per folder", () => {
  const map = mapOf(copyTree(FIXTURE));
  const files = map.modules.flatMap((m) => m.files);
  expect(files).toEqual([
    {
      path: "backend/src/main/java/App.java",
      level: "routed",
      depth: 1,
      dir: "backend/src/main/java",
      via: ["backend/AGENTS.md"],
    },
    {
      path: "web/src/routes/index.tsx",
      level: "routed",
      depth: 1,
      dir: "web/src/routes",
      via: ["web/AGENTS.md"],
    },
  ]);
  expect(map.warnings.map((w) => w.message)).toEqual([
    "backend/src/main/java/: 0 of 1 files pinned (0%, below 50%)",
    "web/src/routes/: 0 of 1 files pinned (0%, below 50%)",
  ]);
});

test("an at line pins a file to its decision record and clears that folder's warning", () => {
  const dir = copyTree(FIXTURE);
  append(
    dir,
    "docs/design.md",
    "\n```claim\ndecision D2\n  at backend/src/main/java/App.java\n```\n",
  );
  const map = mapOf(dir);
  const app = map.modules[0]?.files[0];
  expect(app).toEqual({
    path: "backend/src/main/java/App.java",
    level: "pinned",
    depth: 0,
    via: ["D2"],
  });
  const d2 = map.items.find((i) => i.owner === "D2");
  const design = readFileSync(join(dir, "docs/design.md"), "utf8").split("\n");
  expect(d2?.line).toBe(design.findIndex((l) => l.startsWith("## D2.")) + 1);
  expect(map.warnings.map((w) => w.dir)).toEqual(["web/src/routes"]);
});

test("a backticked file path in a doc section pins; depth counts folders up", () => {
  const dir = copyTree(FIXTURE);
  append(
    dir,
    "docs/architecture.md",
    "\n## Web\n\n`web/src/routes/index.tsx` is the home route.\n",
  );
  writeFileSync(join(dir, "backend/src/Main.java"), "class Main {}\n");
  const map = mapOf(dir);
  const files = Object.fromEntries(map.modules.flatMap((m) => m.files).map((f) => [f.path, f]));
  expect(files["web/src/routes/index.tsx"]?.via).toEqual(["docs/architecture.md § Web"]);
  // backend/AGENTS.md names src/main/java/, so backend/src/Main.java is only reached by backend/
  expect(files["backend/src/Main.java"]).toMatchObject({
    level: "routed",
    depth: 2,
    dir: "backend",
  });
});

test("a module no doc names is none; threshold comes from config; plain text has no color", () => {
  const dir = copyTree(FIXTURE);
  mkdirSync(join(dir, "tools"));
  writeFileSync(join(dir, "tools/run.sh"), "echo\n");
  const modules = [{ path: "backend" }, { path: "web" }, { path: "tools" }];
  const map = docMap(openRepo(dir, { modules, mapMinPinned: 0 }));
  expect(map.modules.find((m) => m.path === "tools")?.files).toEqual([
    { path: "tools/run.sh", level: "none", depth: null, via: [] },
  ]);
  expect(map.warnings).toEqual([]);
  const text = formatMap(map, false);
  expect(text).not.toContain("\x1b[");
  expect(text).toMatch(/none\s+run\.sh/);
});
