import { describe, expect, test } from "bun:test";
import { rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURE, copyTree, errors, replaceIn, run } from "./helpers.ts";

describe("check on the mini fixture", () => {
  test("a filled-in tree has no findings", () => {
    expect(run(copyTree(FIXTURE))).toEqual([]);
  });

  // each mutation breaks one rule; the finding must name that rule, file and severity
  const cases: {
    name: string;
    mutate: (d: string) => void;
    rule: string;
    file: string;
    severity?: "error" | "warn";
  }[] = [
    {
      name: "deleted decision record",
      mutate: (d) =>
        replaceIn(d, "docs/design.md", /## D2\. PostgreSQL\n\nDecision: PostgreSQL 17\.\n\n/, ""),
      rule: "decision-ref",
      file: "backend/AGENTS.md",
    },
    {
      name: "table row without record",
      mutate: (d) =>
        replaceIn(d, "docs/design.md", /## D2\. PostgreSQL\n\nDecision: PostgreSQL 17\.\n\n/, ""),
      rule: "decision-index",
      file: "docs/design.md",
    },
    {
      name: "record missing from table",
      mutate: (d) =>
        replaceIn(d, "docs/design.md", "| D3 | React with TanStack Router | Next.js |\n", ""),
      rule: "decision-index",
      file: "docs/design.md",
    },
    {
      name: "table title drift",
      mutate: (d) =>
        replaceIn(d, "docs/design.md", "| D2 | PostgreSQL |", "| D2 | PostgreSQL 17 |"),
      rule: "decision-index",
      file: "docs/design.md",
      severity: "warn",
    },
    {
      name: "renamed cited section",
      mutate: (d) => replaceIn(d, "docs/architecture.md", "## Storage", "## Persistence"),
      rule: "section-ref",
      file: "backend/AGENTS.md",
    },
    {
      name: "zh mirror missing a section",
      mutate: (d) =>
        replaceIn(d, "docs/architecture.zh.md", "## 角色与权限\n\n会员预订；管理员取消。\n\n", ""),
      rule: "lang-pair",
      file: "docs/architecture.zh.md",
    },
    {
      name: "zh mirror missing a diagram",
      mutate: (d) => replaceIn(d, "docs/architecture.zh.md", /```mermaid[\s\S]*?```\n/, ""),
      rule: "lang-pair",
      file: "docs/architecture.zh.md",
    },
    {
      name: "zh mirror deleted",
      mutate: (d) => unlinkSync(join(d, "docs/testing.zh.md")),
      rule: "lang-pair",
      file: "docs/testing.md",
    },
    {
      name: "broken link",
      mutate: (d) =>
        replaceIn(d, "backend/AGENTS.md", "../docs/testing.md#rules", "../docs/tests.md"),
      rule: "link",
      file: "backend/AGENTS.md",
    },
    {
      name: "broken anchor",
      mutate: (d) => replaceIn(d, "backend/AGENTS.md", "#rules", "#policy"),
      rule: "anchor",
      file: "backend/AGENTS.md",
    },
    {
      name: "missing path in a module route",
      mutate: (d) => rmSync(join(d, "web/src/routes"), { recursive: true }),
      rule: "path",
      file: "web/AGENTS.md",
    },
    {
      name: "renamed one-segment folder in a route",
      mutate: (d) => replaceIn(d, "AGENTS.md", "- `backend/`: Java", "- `backends/`: Java"),
      rule: "path",
      file: "AGENTS.md",
    },
    {
      name: "renamed one-segment folder in docs is an error",
      mutate: (d) =>
        replaceIn(d, "docs/architecture.md", "| `backend/` | Java |", "| `backends/` | Java |"),
      rule: "path",
      file: "docs/architecture.md",
    },
    {
      name: "unknown make target",
      mutate: (d) => replaceIn(d, "docs/testing.md", "`make e2e`", "`make e2e-all`"),
      rule: "make",
      file: "docs/testing.md",
    },
    {
      name: "date line in docs",
      mutate: (d) =>
        replaceIn(d, "docs/testing.md", "# Testing\n", "# Testing\n\nLast updated: 2026-12-01\n"),
      rule: "date-line",
      file: "docs/testing.md",
    },
    {
      name: "CLAUDE.md is a copy",
      mutate: (d) => {
        unlinkSync(join(d, "web/CLAUDE.md"));
        writeFileSync(join(d, "web/CLAUDE.md"), "# web\n");
      },
      rule: "entry-pointer",
      file: "web/CLAUDE.md",
    },
    {
      name: "CLAUDE.md missing",
      mutate: (d) => unlinkSync(join(d, "web/CLAUDE.md")),
      rule: "entry-pointer",
      file: "web/AGENTS.md",
    },
    {
      name: "entry file over budget",
      mutate: (d) => replaceIn(d, "web/AGENTS.md", "## Layout", "x\n".repeat(60) + "## Layout"),
      rule: "entry-size",
      file: "web/AGENTS.md",
    },
    {
      name: "unfilled marker",
      mutate: (d) =>
        replaceIn(d, "docs/testing.md", "## Rules\n", "## Rules\n\nTODO(fill): more rules\n"),
      rule: "todo",
      file: "docs/testing.md",
    },
    {
      name: "configured module without AGENTS.md",
      mutate: (d) => {
        unlinkSync(join(d, "web/CLAUDE.md"));
        unlinkSync(join(d, "web/AGENTS.md"));
      },
      rule: "module-entry",
      file: "web",
    },
  ];

  for (const c of cases) {
    test(c.name, () => {
      const dir = copyTree(FIXTURE);
      c.mutate(dir);
      const found = run(dir).filter((f) => f.rule === c.rule && f.file === c.file);
      expect(found.length).toBeGreaterThan(0);
      expect(found[0]?.severity).toBe(c.severity ?? "error");
    });
  }

  test("marker inside inline code is documentation, not a finding", () => {
    const dir = copyTree(FIXTURE);
    replaceIn(
      dir,
      "docs/testing.md",
      "## Rules\n",
      "## Rules\n\nReplace every `TODO(fill)` marker.\n",
    );
    expect(run(dir)).toEqual([]);
  });

  test("lint codes in inline code are not decision references", () => {
    const dir = copyTree(FIXTURE);
    replaceIn(
      dir,
      "docs/testing.md",
      "## Rules\n",
      "## Rules\n\nRuff ignores `D105` and `D107`.\n",
    );
    expect(run(dir)).toEqual([]);
  });

  test("lowercase parenthetical after a path is prose, not a section list", () => {
    const dir = copyTree(FIXTURE);
    replaceIn(
      dir,
      "web/AGENTS.md",
      "## Layout",
      "Screens follow `docs/testing.md` (sizes, colour, motion).\n\n## Layout",
    );
    expect(run(dir)).toEqual([]);
  });

  test("a bare word in backticks is not a path", () => {
    const dir = copyTree(FIXTURE);
    replaceIn(
      dir,
      "docs/architecture.md",
      "written only by `backend/`",
      "written only by `backends`",
    );
    expect(run(dir)).toEqual([]);
  });

  test("zh mirrors are not required for an en-only config", () => {
    const dir = copyTree(FIXTURE);
    unlinkSync(join(dir, "docs/testing.zh.md"));
    expect(errors(run(dir, { langs: ["en"] }))).toEqual([]);
  });
});

describe("gitignored paths", () => {
  test("a generated folder that is gitignored passes; an unignored missing one fails", () => {
    const dir = copyTree(FIXTURE);
    Bun.spawnSync(["git", "init", "-q"], { cwd: dir });
    writeFileSync(join(dir, "web/.gitignore"), "src/api/generated/\nsrc/models/*.ts\n");
    replaceIn(
      dir,
      "web/AGENTS.md",
      "- `src/routes/`: file routes.",
      "- `src/routes/`: file routes.\n- `src/api/generated/`: client.\n- `src/models/`: generated models.\n- `src/missing/`: nothing.",
    );
    const found = run(dir).filter((f) => f.rule === "path");
    expect(found.map((f) => f.message)).toEqual(["path not found: src/missing/"]);
  });
});
