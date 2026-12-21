import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { findRef, parseHtml, refSource } from "../src/html.ts";
import { docMap, formatMap } from "../src/map.ts";
import { tokens } from "../src/md.ts";
import { openRepo } from "../src/repo.ts";
import { addDoc } from "../src/scaffold.ts";
import { walk } from "../src/walk.ts";
import { FIXTURE, copyTree, replaceIn, run } from "./helpers.ts";

const PAGE = "docs/web-booking.html";

describe("parseHtml", () => {
  test("a data-ref element with an id is a reference target; its source is the whole element", () => {
    const src =
      '<p>intro</p>\n<section id="a" data-ref="Side Bar">\n<h2>x</h2>\n</section>\n<p id="b">y</p>';
    const doc = parseHtml(src);
    expect(doc.refs.map((r) => [r.id, r.title, r.line])).toEqual([["a", "Side Bar", 2]]);
    expect(refSource(doc, doc.refs[0]!)).toBe(
      '<section id="a" data-ref="Side Bar">\n<h2>x</h2>\n</section>',
    );
    expect([...doc.ids]).toEqual([
      ["a", 1],
      ["b", 1],
    ]);
  });

  test("a target is found by its id only; the title is a label", () => {
    const doc = parseHtml('<div id="a" data-ref="Side Bar"></div><div id="c" data-ref></div>');
    expect(findRef(doc, "a")?.title).toBe("Side Bar");
    expect(findRef(doc, "c")?.id).toBe("c");
    expect(findRef(doc, "Side Bar")).toBeUndefined();
    expect(findRef(doc, "A")).toBeUndefined();
  });

  test("data-ref without an id is recorded by line and is not a target", () => {
    const doc = parseHtml("<p>x</p>\n<div data-ref='T'></div>");
    expect(doc.refs).toEqual([]);
    expect(doc.unnamed).toEqual([2]);
  });

  test("href and src are links, including SVG xlink:href; a stylesheet and a script are assets", () => {
    const doc = parseHtml(
      [
        '<link rel="stylesheet" href="assets/a.css">',
        '<link rel="icon" href="assets/i.png">',
        '<script src="assets/a.js"></script>',
        '<svg><use xlink:href="#g" /></svg>',
        '<section id="s" data-ref><img src="shot.png"></section>',
      ].join("\n"),
    );
    expect(doc.links).toEqual([
      { text: "assets/a.css", line: 1, asset: "stylesheet" },
      { text: "assets/i.png", line: 2 },
      { text: "assets/a.js", line: 3, asset: "script" },
      { text: "#g", line: 4 },
      { text: "shot.png", line: 5, ref: "s" },
    ]);
  });

  test("<code> outside <pre> is an inline path span; script, style and code are not prose", () => {
    const doc = parseHtml(
      "<style>.D1 { color: red }</style>\n<p>see D2 and <code>src/a.ts</code></p>\n<pre><code>src/b.ts</code></pre>\n<script>var D3 = 1</script>",
    );
    expect(doc.ticks).toEqual([{ text: "src/a.ts", line: 2 }]);
    expect(doc.prose).toEqual([{ text: "see D2 and ", line: 2 }]);
  });

  test("<template> content is not part of the page; <base> is flagged", () => {
    const doc = parseHtml(
      '<base href="https://x.test/"><template><a id="t" href="gone.html">x</a></template>',
    );
    expect(doc.ids.size).toBe(0);
    expect(doc.links).toEqual([]);
    expect(doc.hasBase).toBe(true);
  });
});

test("text keeps its source line when a character reference decodes to a newline", () => {
  const doc = parseHtml("<p>intro&#10;TODO(fill)</p>\n<p>next</p>");
  expect(doc.prose.map((s) => s.line)).toEqual([1, 2]);
});

test("<base target> alone does not change how links resolve", () => {
  expect(parseHtml('<base target="_blank"><a href="x.html">x</a>').hasBase).toBe(false);
});

describe("check on an HTML doc", () => {
  const cases: {
    name: string;
    mutate: (d: string) => void;
    rule: string;
    file: string;
    severity?: "error" | "warn";
  }[] = [
    {
      name: "no markdown doc routes to the page",
      mutate: (d) =>
        replaceIn(
          d,
          "web/AGENTS.md",
          " The booking screen is `docs/web-booking.html` (room-list).",
          "",
        ),
      rule: "orphan",
      file: PAGE,
    },
    {
      name: "cited target renamed",
      mutate: (d) =>
        replaceIn(d, PAGE, 'id="room-list" data-ref="Room list"', 'id="rooms" data-ref="Rooms"'),
      rule: "section-ref",
      file: "web/AGENTS.md",
    },
    {
      name: "markdown link to an id that is gone",
      mutate: (d) =>
        replaceIn(
          d,
          "web/AGENTS.md",
          "## Layout",
          "[form](../docs/web-booking.html#form)\n\n## Layout",
        ),
      rule: "anchor",
      file: "web/AGENTS.md",
    },
    {
      name: "code-span path with a fragment that is gone",
      mutate: (d) =>
        replaceIn(
          d,
          "web/AGENTS.md",
          "## Layout",
          "See `docs/web-booking.html#form`.\n\n## Layout",
        ),
      rule: "anchor",
      file: "web/AGENTS.md",
    },
    {
      name: "citing an id that has no data-ref",
      mutate: (d) =>
        replaceIn(
          d,
          "web/AGENTS.md",
          "## Layout",
          "See `docs/web-booking.html#legend`.\n\n## Layout",
        ),
      rule: "ref",
      file: "web/AGENTS.md",
      severity: "warn",
    },
    {
      name: "data-ref without an id",
      mutate: (d) =>
        replaceIn(d, PAGE, '<section id="booking-form" data-ref>', "<section data-ref>"),
      rule: "ref",
      file: PAGE,
    },
    {
      name: "a reference target's id used twice",
      mutate: (d) => replaceIn(d, PAGE, '<footer id="legend">', '<footer id="room-list">'),
      rule: "duplicate-id",
      file: PAGE,
    },
    {
      name: "href to a missing file",
      mutate: (d) => replaceIn(d, PAGE, 'href="architecture.md#flows"', 'href="arch.md#flows"'),
      rule: "link",
      file: PAGE,
    },
    {
      name: "href to a markdown heading that is gone",
      mutate: (d) =>
        replaceIn(d, PAGE, 'href="architecture.md#flows"', 'href="architecture.md#flow"'),
      rule: "anchor",
      file: PAGE,
    },
    {
      name: "image that is gone",
      mutate: (d) =>
        replaceIn(
          d,
          PAGE,
          "<h2>Booking form</h2>",
          '<h2>Booking form</h2><img src="assets/form.png" />',
        ),
      rule: "link",
      file: PAGE,
    },
    {
      name: "fragment into the same page with no element",
      mutate: (d) => replaceIn(d, PAGE, 'href="#room-list"', 'href="#rooms"'),
      rule: "anchor",
      file: PAGE,
      severity: "warn",
    },
    {
      name: "script from a URL",
      mutate: (d) =>
        replaceIn(d, PAGE, "</head>", '<script src="https://cdn.example/x.js"></script></head>'),
      rule: "remote-asset",
      file: PAGE,
      severity: "warn",
    },
    {
      name: "decision ID with no record",
      mutate: (d) => replaceIn(d, PAGE, "record D3 chose", "record D9 chose"),
      rule: "decision-ref",
      file: PAGE,
    },
    {
      name: "<code> path that is gone",
      mutate: (d) =>
        replaceIn(
          d,
          PAGE,
          "<h2>Room list</h2>",
          "<h2>Room list</h2><code>web/src/routes/gone.tsx</code>",
        ),
      rule: "path",
      file: PAGE,
    },
    {
      name: "unfilled marker",
      mutate: (d) => replaceIn(d, PAGE, "Sizes are in CSS pixels.", "TODO(fill): units"),
      rule: "todo",
      file: PAGE,
    },
  ];
  for (const c of cases) {
    test(c.name, () => {
      const dir = copyTree(FIXTURE);
      c.mutate(dir);
      const hit = run(dir).filter((f) => f.rule === c.rule && f.file === c.file);
      expect(hit.map((f) => f.severity)).toEqual([c.severity ?? "error"]);
    });
  }

  test("content the page does not cite with is left alone", () => {
    const dir = copyTree(FIXTURE);
    // D-shaped text in style, script and code; duplicate ids that are not targets; URLs; a
    // root-absolute path; an empty fragment
    replaceIn(
      dir,
      PAGE,
      '<footer id="legend">',
      '<style>.D77 {}</style><script>const D78 = "#gone";</script><code>D79</code>' +
        '<i id="dup"></i><i id="dup"></i><a href="https://example.com/x">x</a>' +
        '<a href="/static/app.css">y</a><a href="#">top</a><a href="mailto:a@example.com">m</a>' +
        '<footer id="legend">',
    );
    expect(run(dir)).toEqual([]);
  });

  test("HTML outside the docs folder is code, not a doc", () => {
    const dir = copyTree(FIXTURE);
    writeFileSync(
      join(dir, "web/index.html"),
      '<a href="gone.html">x</a><div data-ref></div> D9 TODO(fill)',
    );
    expect(run(dir)).toEqual([]);
  });

  test("a page reached only through another HTML doc is routed; one nobody links is an orphan", () => {
    const dir = copyTree(FIXTURE);
    mkdirSync(join(dir, "docs/assets"));
    writeFileSync(join(dir, "docs/assets/frame.html"), "<p>embedded</p>");
    writeFileSync(join(dir, "docs/web-loose.html"), "<p>loose</p>");
    replaceIn(
      dir,
      PAGE,
      "<h2>Booking form</h2>",
      '<h2>Booking form</h2><iframe src="assets/frame.html"></iframe>',
    );
    expect(run(dir).map((f) => [f.rule, f.file])).toEqual([["orphan", "docs/web-loose.html"]]);
  });

  test("relative links are not resolved under <base>", () => {
    const dir = copyTree(FIXTURE);
    replaceIn(dir, PAGE, "<title>", '<base href="https://example.com/app/" /><title>');
    replaceIn(dir, PAGE, 'href="architecture.md#flows"', 'href="pricing.html"');
    expect(run(dir)).toEqual([]);
  });

  test("the scaffolded page needs filling and routing, and nothing else", () => {
    const dir = copyTree(FIXTURE);
    const r = addDoc(dir, "web-settings", true);
    expect(r.written).toEqual(["docs/web-settings.html"]);
    const rules = run(dir)
      .filter((f) => f.file === "docs/web-settings.html")
      .map((f) => f.rule);
    expect([...new Set(rules)].sort()).toEqual(["orphan", "todo"]);
    const page = parseHtml(readFileSync(join(dir, "docs/web-settings.html"), "utf8"));
    expect(page.refs.map((x) => x.id)).toEqual(["overview"]);
  });
});

describe("citation forms", () => {
  const cite = (text: string) => {
    const dir = copyTree(FIXTURE);
    replaceIn(dir, "docs/architecture.md", "## Open questions", text + "\n\n## Open questions");
    return dir;
  };

  test("a bare file name beside the citing doc is checked and routes the page", () => {
    const dir = cite("See `web-booking.html#gone`.");
    replaceIn(
      dir,
      "web/AGENTS.md",
      " The booking screen is `docs/web-booking.html` (room-list).",
      "",
    );
    expect(run(dir).map((f) => [f.rule, f.file])).toEqual([["anchor", "docs/architecture.md"]]);
  });

  test("a percent-encoded fragment names the same target in a code span and in a link", () => {
    const dir = cite(
      "See `docs/web-booking.html#room%2Dlist` and [list](web-booking.html#room%2Dlist).",
    );
    expect(run(dir)).toEqual([]);
    expect(docMap(openRepo(dir)).refs.find((r) => r.id === "room-list")?.citedBy).toEqual([
      "docs/architecture.md",
      "web/AGENTS.md",
    ]);
  });

  test("a section list names ids; parentheses with more than one word are prose", () => {
    const dir = cite(
      "Read `docs/web-booking.html` (booking-form), `docs/web-booking.html` (both sizes) and `docs/web-booking.html` (Room list).",
    );
    expect(run(dir)).toEqual([]);
    const refs = docMap(openRepo(dir)).refs;
    expect(refs.find((r) => r.id === "booking-form")?.citedBy).toEqual(["docs/architecture.md"]);
    expect(refs.find((r) => r.id === "room-list")?.citedBy).toEqual(["web/AGENTS.md"]);
  });
});

describe("walk and map with an HTML doc", () => {
  test("a markdown link counts like a code span: one target, or the whole page", () => {
    const page = (dir: string) => parseHtml(readFileSync(join(dir, PAGE), "utf8"));
    const route = (link: string) => {
      const dir = copyTree(FIXTURE);
      replaceIn(
        dir,
        "web/AGENTS.md",
        " The booking screen is `docs/web-booking.html` (room-list).",
        ` See [the screen](${link}).`,
      );
      return { dir, web: walk(openRepo(dir)).find((r) => r.entry === "web/AGENTS.md") };
    };
    const one = route("../docs/web-booking.html#booking-form");
    const form = findRef(page(one.dir), "booking-form")!;
    expect(one.web?.parts.at(-1)).toEqual({
      label: `${PAGE} § booking-form`,
      tokens: tokens(refSource(page(one.dir), form)),
    });
    const all = route("../docs/web-booking.html");
    expect(all.web?.parts.at(-1)).toEqual({
      label: `${PAGE} (whole file)`,
      tokens: tokens(page(all.dir).source),
    });
  });

  test("a cited target counts as that element's source, not the page", () => {
    const dir = copyTree(FIXTURE);
    const web = walk(openRepo(dir)).find((r) => r.entry === "web/AGENTS.md");
    const page = parseHtml(readFileSync(join(dir, PAGE), "utf8"));
    const part = web?.parts.find((p) => p.label === `${PAGE} § room-list`);
    expect(part?.tokens).toBe(tokens(refSource(page, findRef(page, "room-list")!)));
    expect(part!.tokens).toBeLessThan(tokens(page.source));
    expect(web?.parts.some((p) => p.label === `${PAGE} (whole file)`)).toBe(false);
  });

  test("a page cited with no target counts whole", () => {
    const dir = copyTree(FIXTURE);
    replaceIn(dir, "web/AGENTS.md", " (room-list)", "");
    const web = walk(openRepo(dir)).find((r) => r.entry === "web/AGENTS.md");
    const page = readFileSync(join(dir, PAGE), "utf8");
    expect(web?.parts.find((p) => p.label === `${PAGE} (whole file)`)?.tokens).toBe(tokens(page));
  });

  test("map lists each target with the docs that cite it", () => {
    const dir = copyTree(FIXTURE);
    replaceIn(
      dir,
      "docs/architecture.md",
      "## Open questions",
      "The form is `docs/web-booking.html#booking-form`.\n\n## Open questions",
    );
    const map = docMap(openRepo(dir));
    expect(map.refs.map((r) => [r.id, r.citedBy])).toEqual([
      ["room-list", ["web/AGENTS.md"]],
      ["booking-form", ["docs/architecture.md"]],
    ]);
    const text = formatMap(map, false);
    expect(text).toMatch(/#room-list\s+Room list\s+cited by web\/AGENTS\.md/);
  });

  test("a <code> path inside a target pins the file to that target", () => {
    const dir = copyTree(FIXTURE);
    replaceIn(
      dir,
      PAGE,
      "<h2>Room list</h2>",
      "<h2>Room list</h2><code>web/src/routes/index.tsx</code>",
    );
    const map = docMap(openRepo(dir));
    const f = map.modules
      .flatMap((m) => m.files)
      .find((x) => x.path === "web/src/routes/index.tsx");
    expect(f).toMatchObject({ level: "pinned", via: [`${PAGE} § room-list`] });
  });
});
