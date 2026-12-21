import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURE, copyTree, replaceIn, run } from "./helpers.ts";

const PAGE = "docs/web-booking.html";
/** A tree with one error (a broken link in backend/AGENTS.md) and one warning (a dead same-page fragment). */
function broken(): string {
  const dir = copyTree(FIXTURE);
  replaceIn(dir, "backend/AGENTS.md", "../docs/testing.md#rules", "../docs/tests.md");
  replaceIn(dir, PAGE, 'href="#room-list"', 'href="#rooms"');
  return dir;
}
const brief = (dir: string, rules?: Record<string, "off" | "warn" | "error">) =>
  run(dir, rules ? { rules } : {}).map((f) => `${f.rule} ${f.severity}`);

describe("rules in agentdoc.json", () => {
  test("without overrides each rule keeps its own severity", () => {
    expect(brief(broken())).toEqual(["link error", "anchor warn"]);
  });

  test("off drops a rule's findings; warn and error set their severity", () => {
    expect(brief(broken(), { link: "off" })).toEqual(["anchor warn"]);
    expect(brief(broken(), { link: "warn", anchor: "error" })).toEqual([
      "link warn",
      "anchor error",
    ]);
  });

  test("the override is read from the config file", () => {
    const dir = broken();
    replaceIn(dir, "agentdoc.json", '"name": "mini"', '"name": "mini", "rules": { "link": "off" }');
    expect(brief(dir)).toEqual(["anchor warn"]);
  });

  test("a level that is not off, warn or error is rejected", () => {
    const dir = broken();
    replaceIn(
      dir,
      "agentdoc.json",
      '"name": "mini"',
      '"name": "mini", "rules": { "link": "quiet" }',
    );
    expect(() => run(dir)).toThrow();
  });
});

describe("ignore comments", () => {
  const line = (dir: string) =>
    readFileSync(join(dir, "backend/AGENTS.md"), "utf8")
      .split("\n")
      .find((l) => l.includes("../docs/tests.md"))!;

  test("a comment silences the named rule on its own line", () => {
    const dir = broken();
    replaceIn(dir, "backend/AGENTS.md", line(dir), line(dir) + " <!-- agentdoc-ignore link -->");
    expect(brief(dir)).toEqual(["anchor warn"]);
  });

  test("a comment on the line above silences the next line, and no further", () => {
    const dir = broken();
    replaceIn(dir, "backend/AGENTS.md", line(dir), "<!-- agentdoc-ignore link -->\n" + line(dir));
    expect(brief(dir)).toEqual(["anchor warn"]);
    const far = broken();
    replaceIn(far, "backend/AGENTS.md", line(far), "<!-- agentdoc-ignore link -->\n\n" + line(far));
    expect(brief(far)).toEqual(["link error", "anchor warn"]);
  });

  test("only the named rules are silenced; several can be named", () => {
    const dir = broken();
    replaceIn(dir, "backend/AGENTS.md", line(dir), line(dir) + " <!-- agentdoc-ignore anchor -->");
    expect(brief(dir)).toEqual(["link error", "anchor warn"]);
    const both = broken();
    replaceIn(
      both,
      "backend/AGENTS.md",
      line(both),
      line(both) + " <!-- agentdoc-ignore path, link -->",
    );
    expect(brief(both)).toEqual(["anchor warn"]);
  });

  test("agentdoc-ignore-file covers the whole file, in HTML too", () => {
    const dir = broken();
    replaceIn(dir, PAGE, "<body>", "<body><!-- agentdoc-ignore-file anchor -->");
    expect(brief(dir)).toEqual(["link error"]);
  });

  test("in markdown a directive inside a code span or a fence is an example", () => {
    const dir = broken();
    replaceIn(
      dir,
      "backend/AGENTS.md",
      line(dir),
      line(dir) +
        " Write `agentdoc-ignore-file link` to silence it.\n\n```\nagentdoc-ignore-file link\n```",
    );
    expect(brief(dir)).toEqual(["link error", "anchor warn"]);
  });

  test("the directive works in a Makefile comment", () => {
    const dir = copyTree(FIXTURE);
    const mk = join(dir, "Makefile");
    writeFileSync(mk, readFileSync(mk, "utf8") + "\n# see D9\n");
    expect(brief(dir)).toEqual(["decision-ref error"]);
    writeFileSync(mk, readFileSync(mk, "utf8") + "# agentdoc-ignore-file decision-ref\n");
    expect(brief(dir)).toEqual([]);
  });
});

describe("orphan markdown docs", () => {
  const orphans = (dir: string) =>
    run(dir, { langs: ["en"] })
      .filter((f) => f.rule === "orphan")
      .map((f) => f.file);
  const withNotes = () => {
    const dir = copyTree(FIXTURE);
    writeFileSync(join(dir, "docs/web-notes.md"), "# Web notes\n\nNotes.\n");
    return dir;
  };

  test("a doc under docs/ that nothing names is an orphan", () => {
    expect(orphans(withNotes())).toEqual(["docs/web-notes.md"]);
  });

  test("a code-span path, a link or a section list from a module AGENTS.md routes it", () => {
    for (const cite of [
      "`docs/web-notes.md`",
      "[notes](../docs/web-notes.md)",
      "`docs/web-notes.md` (Web notes)",
    ]) {
      const dir = withNotes();
      replaceIn(dir, "web/AGENTS.md", "## Layout", `See ${cite}.\n\n## Layout`);
      expect(orphans(dir)).toEqual([]);
    }
  });

  test("a doc reached through a routed doc is routed; one reached only from an orphan is not", () => {
    const dir = withNotes();
    replaceIn(
      dir,
      "docs/architecture.md",
      "## Open questions",
      "See `web-notes.md`.\n\n## Open questions",
    );
    expect(orphans(dir)).toEqual([]);
    const loop = withNotes();
    writeFileSync(join(loop, "docs/web-more.md"), "# More\n\nSee `docs/web-notes.md`.\n");
    expect(orphans(loop)).toEqual(["docs/web-more.md", "docs/web-notes.md"]);
  });

  test("a language mirror follows its primary file, and what only the mirror cites is routed", () => {
    const dir = withNotes();
    writeFileSync(join(dir, "docs/web-notes.zh.md"), "# 笔记\n\n见 `docs/web-zh-only.md`。\n");
    writeFileSync(join(dir, "docs/web-zh-only.md"), "# Only\n\nText.\n");
    expect(orphans(dir)).toEqual(["docs/web-notes.md", "docs/web-zh-only.md"]);
    replaceIn(dir, "web/AGENTS.md", "## Layout", "See `docs/web-notes.md`.\n\n## Layout");
    expect(orphans(dir)).toEqual([]);
  });

  test("a dotted name that is not a language tag is its own doc", () => {
    const dir = copyTree(FIXTURE);
    writeFileSync(join(dir, "docs/testing.setup.md"), "# Setup\n\nText.\n");
    expect(orphans(dir)).toEqual(["docs/testing.setup.md"]);
  });

  test("only docs/AGENTS.md is a root; a nested AGENTS.md under docs/ must be routed", () => {
    const dir = withNotes();
    mkdirSync(join(dir, "docs/topic"));
    writeFileSync(join(dir, "docs/topic/AGENTS.md"), "# Topic\n\nSee `docs/web-notes.md`.\n");
    symlinkSync("AGENTS.md", join(dir, "docs/topic/CLAUDE.md"));
    expect(orphans(dir)).toEqual(["docs/topic/AGENTS.md", "docs/web-notes.md"]);
  });
});
