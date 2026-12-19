import { describe, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { decisionRecords, decisionRows } from "../src/refs.ts";
import { parseDoc } from "../src/md.ts";
import {
  SKILL_PATH,
  addDecision,
  addDoc,
  addModule,
  index,
  init,
  installSkill,
  intake,
  type InitOptions,
} from "../src/scaffold.ts";
import { run, tempDir } from "./helpers.ts";

const GOLDEN = join(import.meta.dir, "golden");

/** path -> file content, or "-> target" for a symlink */
function snapshot(root: string, rel = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of readdirSync(join(root, rel)).sort()) {
    const p = rel ? `${rel}/${e}` : e;
    const abs = join(root, p);
    const st = lstatSync(abs);
    if (st.isSymbolicLink()) out[p] = `-> ${readlinkSync(abs)}`;
    else if (st.isDirectory()) Object.assign(out, snapshot(root, p));
    else out[p] = readFileSync(abs, "utf8");
  }
  return out;
}

/** Compare a tree with test/golden/<name>; UPDATE_GOLDEN=1 rewrites the golden copy. */
function expectGolden(dir: string, name: string) {
  const golden = join(GOLDEN, name);
  if (process.env.UPDATE_GOLDEN) {
    rmSync(golden, { recursive: true, force: true });
    cpSync(dir, golden, { recursive: true, verbatimSymlinks: true });
  }
  expect(snapshot(dir)).toEqual(snapshot(golden));
}

const base = (dir: string, o: Partial<InitOptions> = {}): InitOptions => ({
  dir,
  name: "shop",
  summary: "An online shop for a single store.",
  modules: [
    { path: "api", stack: "Go" },
    { path: "web", stack: "React, TanStack Router" },
  ],
  langs: ["en"],
  ...o,
});

describe("init", () => {
  test("en layout matches the golden tree", () => {
    const dir = tempDir();
    init(base(dir));
    expectGolden(dir, "init-en");
  });

  test("en+zh layout matches the golden tree", () => {
    const dir = tempDir();
    init(base(dir, { langs: ["en", "zh"] }));
    expectGolden(dir, "init-en-zh");
  });

  test("a fresh tree fails check only on unfilled markers", () => {
    for (const langs of [["en"], ["en", "zh"]]) {
      const dir = tempDir();
      init(base(dir, { langs }));
      const rules = new Set(run(dir).map((f) => f.rule));
      expect([...rules]).toEqual(["todo"]);
    }
  });

  test("existing files are left as they are", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "AGENTS.md"), "# mine\n");
    writeFileSync(join(dir, "Makefile"), "all:\n");
    const r = init(base(dir));
    expect(r.skipped).toEqual(["AGENTS.md"]);
    expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toBe("# mine\n");
    expect(readFileSync(join(dir, "Makefile"), "utf8")).toBe("all:\n");
    expect(r.notes.some((n) => n.startsWith("Makefile exists"))).toBe(true);
  });
});

describe("skill install", () => {
  test("init installs the skill and the Claude Code link; install refreshes a stale copy", () => {
    const dir = tempDir();
    init(base(dir));
    const skillFile = join(dir, SKILL_PATH);
    const text = readFileSync(skillFile, "utf8");
    expect(text).toStartWith("---\nname: agentdoc\n");
    expect(readlinkSync(join(dir, ".claude/skills/agentdoc"))).toBe(
      "../../.agents/skills/agentdoc",
    );
    expect(readFileSync(join(dir, ".claude/skills/agentdoc/SKILL.md"), "utf8")).toBe(text);

    expect(installSkill(dir, text).written).toEqual([]);
    writeFileSync(skillFile, "old\n");
    expect(installSkill(dir, text).written).toEqual([SKILL_PATH]);
    expect(readFileSync(skillFile, "utf8")).toBe(text);
  });

  test("install into an existing project leaves a foreign .claude/skills/agentdoc alone", () => {
    const dir = tempDir();
    mkdirSync(join(dir, ".claude/skills/agentdoc"), { recursive: true });
    const r = installSkill(dir, "x\n");
    expect(r.written).toEqual([SKILL_PATH]);
    expect(r.notes[0]).toContain("is not a link");
  });

  test("the installed skill adds no findings", () => {
    const dir = tempDir();
    init(base(dir));
    expect(run(dir).filter((f) => f.file.startsWith(".agents/") && f.rule !== "todo")).toEqual([]);
  });
});

describe("add and index", () => {
  test("add module routes it from the root and both architecture docs", () => {
    const dir = tempDir();
    init(base(dir, { langs: ["en", "zh"] }));
    addModule(dir, "worker", "Go");
    expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toContain(
      "- `web/`: React, TanStack Router\n- `worker/`: Go\n",
    );
    for (const f of ["docs/architecture.md", "docs/architecture.zh.md"]) {
      expect(readFileSync(join(dir, f), "utf8")).toContain("| `worker/` | Go | TODO(fill) |");
    }
    expect(readlinkSync(join(dir, "worker/CLAUDE.md"))).toBe("AGENTS.md");
    const cfg = JSON.parse(readFileSync(join(dir, "agentdoc.json"), "utf8"));
    expect(cfg.modules.map((m: { path: string }) => m.path)).toEqual(["api", "web", "worker"]);
    expect(() => addModule(dir, "worker")).toThrow("already exists");
  });

  test("add module into an init with no modules replaces the placeholders", () => {
    const dir = tempDir();
    init(base(dir, { modules: [] }));
    addModule(dir, "api", "Go");
    const root = readFileSync(join(dir, "AGENTS.md"), "utf8");
    expect(root).toContain("- `api/`: Go");
    expect(root).not.toContain("one line per module");
    expect(readFileSync(join(dir, "docs/architecture.md"), "utf8")).not.toContain(
      "| TODO(fill) | | |",
    );
  });

  test("add decision numbers records and keeps the table in step in every language", () => {
    const dir = tempDir();
    init(base(dir, { langs: ["en", "zh"] }));
    expect(addDecision(dir, "PostgreSQL", "MySQL").id).toBe(1);
    expect(addDecision(dir, "Go for the API").id).toBe(2);
    for (const f of ["docs/design.md", "docs/design.zh.md"]) {
      const doc = parseDoc(readFileSync(join(dir, f), "utf8"));
      expect([...decisionRecords(doc).keys()]).toEqual([1, 2]);
      expect(decisionRows(doc).map((r) => r.raw)).toEqual([
        "| D1 | PostgreSQL | MySQL |",
        "| D2 | Go for the API | TODO(fill) |",
      ]);
    }
    expect([...new Set(run(dir).map((f) => f.rule))]).toEqual(["todo"]);
  });

  test("index rebuilds titles from records, keeps 'instead of' cells, and is idempotent", () => {
    const dir = tempDir();
    init(base(dir));
    addDecision(dir, "PostgreSQL", "MySQL");
    const p = join(dir, "docs/design.md");
    writeFileSync(p, readFileSync(p, "utf8").replace("## D1. PostgreSQL", "## D1. PostgreSQL 17"));
    expect(index(dir).written).toEqual(["docs/design.md"]);
    expect(readFileSync(p, "utf8")).toContain("| D1 | PostgreSQL 17 | MySQL |");
    expect(index(dir).written).toEqual([]);
  });

  test("add doc enforces the module prefix and writes mirrors", () => {
    const dir = tempDir();
    init(base(dir, { langs: ["en", "zh"] }));
    addDoc(dir, "web-accessibility");
    expect(existsSync(join(dir, "docs/web-accessibility.md"))).toBe(true);
    expect(existsSync(join(dir, "docs/web-accessibility.zh.md"))).toBe(true);
    expect(() => addDoc(dir, "billing-rules")).toThrow('prefix "billing"');
    expect(() => addDoc(dir, "Web_Rules")).toThrow("kebab-case");
  });

  test("intake starts a conflicts file that cites the spec", () => {
    const dir = tempDir();
    init(base(dir));
    writeFileSync(join(dir, "docs/prd.pdf"), "");
    intake(dir, join(dir, "docs/prd.pdf"));
    const text = readFileSync(join(dir, "docs/design-conflicts.md"), "utf8");
    expect(text).toStartWith("# Design conflicts with prd.pdf");
    expect(text).toContain("`docs/prd.pdf`");
    expect(run(dir).filter((f) => f.rule !== "todo")).toEqual([]);
    expect(intake(dir, join(dir, "docs/prd.pdf")).skipped).toEqual(["docs/design-conflicts.md"]);
  });
});
