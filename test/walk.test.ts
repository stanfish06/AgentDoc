import { expect, test } from "bun:test";
import { openRepo } from "../src/repo.ts";
import { walk } from "../src/walk.ts";
import { FIXTURE, copyTree, replaceIn } from "./helpers.ts";

test("a route counts cited sections and records, not whole files", () => {
  const routes = walk(openRepo(copyTree(FIXTURE)));
  const backend = routes.find((r) => r.entry === "backend/AGENTS.md");
  expect(backend?.parts.map((p) => p.label)).toEqual([
    "AGENTS.md",
    "backend/AGENTS.md",
    "docs/architecture.md § Modules",
    "docs/architecture.md § Storage",
    "docs/architecture.md § Roles and permissions",
    "docs/design.md records D1 D2",
  ]);
  const web = routes.find((r) => r.entry === "web/AGENTS.md");
  expect(web?.parts.map((p) => p.label)).toContain("docs/architecture.md § Flows");
});

test("citing a whole doc counts the whole doc", () => {
  const dir = copyTree(FIXTURE);
  replaceIn(
    dir,
    "web/AGENTS.md",
    "## Layout",
    "Read `docs/testing.md` before adding tests.\n\n## Layout",
  );
  const web = walk(openRepo(dir)).find((r) => r.entry === "web/AGENTS.md");
  expect(web?.parts.map((p) => p.label)).toContain("docs/testing.md (whole file)");
});

test("a route over budget is marked", () => {
  const routes = walk(openRepo(copyTree(FIXTURE), { walkMaxTokens: 200 }));
  expect(routes.find((r) => r.entry === "backend/AGENTS.md")?.over).toBe(true);
  expect(routes.find((r) => r.entry === "docs/AGENTS.md")?.over).toBe(false);
});
