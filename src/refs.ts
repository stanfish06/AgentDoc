// References that docs make to files, sections and decision records. Shared by check and walk.
import { lstatSync, readlinkSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { type Doc, type Heading, type Span, slug } from "./md.ts";
import { isHtmlDoc, isMarkdown, type Repo } from "./repo.ts";

/** Folders a relative path in a doc may be relative to: the doc's folder, the root, its module, any module. */
function bases(repo: Repo, file: string): string[] {
  const dir = dirname(file) === "." ? "" : dirname(file);
  const own = repo.modules
    .filter((m) => file.startsWith(m + "/"))
    .sort((a, b) => b.length - a.length);
  return [...new Set([dir, "", ...own, ...repo.modules])];
}

const rel = (base: string, p: string) => normalize(base ? join(base, p) : p).replace(/\/+$/, "");

export function resolvePath(repo: Repo, file: string, p: string): string | undefined {
  for (const b of bases(repo, file)) {
    const r = rel(b, p);
    if (!r.startsWith("..") && repo.exists(r)) return r;
  }
  return undefined;
}

export function isIgnoredPath(repo: Repo, file: string, p: string): boolean {
  // directory patterns such as "generated/" only match with the trailing slash
  const dirSuffix = p.endsWith("/") ? "/" : "";
  return bases(repo, file).some((b) => repo.ignored(rel(b, p) + dirSuffix));
}

const NOT_PATH = /[\s<>{}*$|?=,;()]|:\/\//;

/**
 * Clean an inline code span into a path, or undefined when it does not look like one.
 * A path is one segment ending in "/", or has at least two segments and ends in "/", has a file
 * extension, or starts with a folder that exists. A bare word such as `src` is not a path.
 */
export function pathLike(repo: Repo, file: string, span: string): string | undefined {
  if (NOT_PATH.test(span) || /^[/~@-]/.test(span)) return undefined;
  const p = span.replace(/#.*$/, "").replace(/:\d+(-\d+)?$/, "");
  const segs = p.split("/").filter(Boolean);
  if (segs.some((s) => s === "...")) return undefined;
  if (segs.length === 1) return p.endsWith("/") ? p : undefined;
  if (p.endsWith("/") || /\.[A-Za-z0-9]+$/.test(segs[segs.length - 1] ?? "")) return p;
  const first = segs[0] ?? "";
  return bases(repo, file).some((b) => repo.exists(rel(b, first))) ? p : undefined;
}

export type SectionRef = {
  line: number;
  target: string;
  resolved?: string;
  items: string[];
  strict: boolean;
};

const SECTION_LIST = /`([^`\s]+\.(?:md|html?))`\s*\(([^)]+)\)/g;
const SECTION_IN = /\b([A-Z][\w-]*(?: (?:[a-z][\w-]*))*) in `([^`\s]+\.md)`/g;
const NOT_HEADING =
  /^(D\d+|Read|See|Details|Notes?|More|Defined|Listed|Described|Documented|Stated|It|This|That)\b/;
const TRAILING_NOUN = / (table|section|list|diagram|chapter)$/;

/**
 * Section citations. Strict: `path.md` (A, B and C) lists headings of path.md, and
 * `path.html` (a, b) lists reference targets of an HTML doc by id.
 * Loose: "Heading in `path.md`"; too ambiguous to report, so only walk uses it, and only when the heading exists.
 */
export function sectionRefs(repo: Repo, file: string, doc: Doc): SectionRef[] {
  const out: SectionRef[] = [];
  doc.lines.forEach((line, i) => {
    if (doc.fenced[i]) return;
    for (const m of line.matchAll(SECTION_LIST)) {
      const target = m[1] ?? "";
      const items = (m[2] ?? "")
        .split(/[,;]\s*/)
        .map((s) => s.replace(/^and\s+/, "").trim())
        .filter(Boolean);
      const resolved = resolvePath(repo, file, target);
      // headings start with a capital; "(both languages)" or "(sizes, colour)" is prose.
      // An HTML target is named by its id, which is one word.
      const shape = /\.html?$/.test(target) ? /^\S+$/ : /^[A-Z]/;
      if (!items.every((s) => shape.test(s) && !/\bD\d+\b/.test(s))) continue;
      out.push({ line: i + 1, target, resolved, items, strict: true });
    }
    for (const m of line.matchAll(SECTION_IN)) {
      const name = (m[1] ?? "").replace(TRAILING_NOUN, "");
      if (NOT_HEADING.test(name)) continue;
      const target = m[2] ?? "";
      out.push({
        line: i + 1,
        target,
        resolved: resolvePath(repo, file, target),
        items: [name],
        strict: false,
      });
    }
  });
  return out;
}

const norm = (s: string) => s.replace(/`/g, "").trim().toLowerCase();

/** Headings that an item names. "Roles and permissions" may be one heading or two. */
export function findHeadings(doc: Doc, item: string): Heading[] | undefined {
  const one = doc.headings.find((h) => norm(h.text) === norm(item));
  if (one) return [one];
  if (!/ and /.test(item)) return undefined;
  const parts = item.split(/ and /).map((p) => doc.headings.find((h) => norm(h.text) === norm(p)));
  return parts.every((h) => h) ? (parts as Heading[]) : undefined;
}

/** Split at the first #: an id may itself contain one. */
export function splitFragment(s: string): [path: string, fragment: string | undefined] {
  const i = s.indexOf("#");
  return i === -1 ? [s, undefined] : [s.slice(0, i), s.slice(i + 1)];
}

/** Percent-decode, leaving text with a literal % as it is. */
export const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/**
 * The repo path and fragment a relative link names, or undefined for a URL or a template
 * placeholder. A link with only a fragment targets its own file.
 */
export function linkTarget(
  file: string,
  href: string,
): { target: string; own: boolean; anchor?: string } | undefined {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.includes("{")) return undefined;
  const [raw, anchor] = splitFragment(href);
  const path = decode(raw.replace(/\?.*$/, ""));
  return {
    target: path ? join(dirname(file), path).replace(/^\.\//, "") : file,
    own: !path,
    ...(anchor ? { anchor: decode(anchor) } : {}),
  };
}

/**
 * How a fragment resolves in a doc. Markdown: a heading slug. HTML doc: "ok" for a data-ref
 * target, "undeclared" for an id nobody declared as a target. Other files are not checked.
 */
export function anchorState(
  repo: Repo,
  target: string,
  anchor: string,
): "ok" | "undeclared" | "missing" {
  if (isMarkdown(target))
    return repo.doc(target).headings.some((h) => slug(h.text) === anchor) ? "ok" : "missing";
  if (!isHtmlDoc(repo, target)) return "ok";
  const doc = repo.html(target);
  if (doc.refs.some((r) => r.id === anchor)) return "ok";
  return doc.ids.has(anchor) ? "undeclared" : "missing";
}

/** The HTML doc and fragment an inline code span such as `docs/web-panel.html#sidebar` names. */
export function htmlTick(
  repo: Repo,
  file: string,
  span: string,
): { target: string; anchor?: string } | undefined {
  const [path, anchor] = splitFragment(span);
  // pathLike wants two segments; a bare `panel.html` beside the citing doc is still a path
  const p = pathLike(repo, file, span) ?? (/^[\w.-]+\.html?$/.test(path) ? path : undefined);
  const target = p && resolvePath(repo, file, p);
  if (!target || !isHtmlDoc(repo, target)) return undefined;
  return { target, ...(anchor ? { anchor: decode(anchor) } : {}) };
}

export type DocCite = { from: string; line: number; target: string; ref?: string };

/** A doc that must be routed to: markdown under the docs folder, or an HTML doc. */
export const isRoutedDoc = (repo: Repo, f: string) =>
  isHtmlDoc(repo, f) || (isMarkdown(f) && f.startsWith(repo.cfg.docsDir + "/"));

/**
 * Every place a markdown or HTML doc names another doc: links, code-span paths and section
 * citations. `ref` is the HTML reference target or the markdown heading that was named.
 */
export function docCites(repo: Repo): DocCite[] {
  const out: DocCite[] = [];
  const push = (from: string, line: number, target: string, ref?: string) => {
    if (target !== from && isRoutedDoc(repo, target) && repo.exists(target))
      out.push({ from, line, target, ...(ref ? { ref } : {}) });
  };
  const link = (from: string, l: Span) => {
    const t = linkTarget(from, l.text);
    if (t) push(from, l.line, t.target, t.anchor);
  };
  const tick = (from: string, s: Span) => {
    const html = htmlTick(repo, from, s.text);
    if (html) return push(from, s.line, html.target, html.anchor);
    // a bare `design.md` beside the citing doc is a path too
    const p = pathLike(repo, from, s.text) ?? (/^[\w.-]+\.md$/.test(s.text) ? s.text : undefined);
    const target = p && resolvePath(repo, from, p);
    if (target) push(from, s.line, target);
  };
  for (const from of repo.files) {
    if (isMarkdown(from)) {
      const doc = repo.doc(from);
      doc.links.forEach((l) => link(from, l));
      doc.ticks.forEach((t) => tick(from, t));
      for (const ref of sectionRefs(repo, from, doc))
        if (ref.resolved) for (const item of ref.items) push(from, ref.line, ref.resolved, item);
    } else if (isHtmlDoc(repo, from)) {
      const doc = repo.html(from);
      if (!doc.hasBase)
        doc.links.filter((l) => !l.text.startsWith("/")).forEach((l) => link(from, l));
      doc.ticks.forEach((t) => tick(from, t));
    }
  }
  return out;
}

const RANGE = /\bD(\d+)\s*(?:to|through|-|–|—|至|到)\s*D(\d+)\b/g;
const SINGLE = /\bD(\d+)\b/g;

/**
 * Decision IDs cited outside fenced code and inline code; "D2 to D6" expands to every ID in between.
 * Inline code is skipped because lint rule codes (`D105`) share the shape.
 */
export function decisionRefs(lines: string[], fenced?: boolean[]): { id: number; line: number }[] {
  const out: { id: number; line: number }[] = [];
  lines.forEach((raw, i) => {
    if (fenced?.[i]) return;
    const line = raw.replace(/`[^`]+`/g, "");
    for (const m of line.matchAll(RANGE)) {
      const a = Number(m[1]);
      const b = Number(m[2]);
      for (let id = Math.min(a, b); id <= Math.max(a, b); id++) out.push({ id, line: i + 1 });
    }
    for (const m of line.matchAll(SINGLE)) out.push({ id: Number(m[1]), line: i + 1 });
  });
  return out;
}

const RECORD = /^D(\d+)\.\s+(.+)$/;

export function decisionRecords(doc: Doc): Map<number, { title: string; heading: Heading }> {
  const out = new Map<number, { title: string; heading: Heading }>();
  for (const h of doc.headings) {
    const m = h.level === 2 ? h.text.match(RECORD) : null;
    if (m) out.set(Number(m[1]), { title: (m[2] ?? "").trim(), heading: h });
  }
  return out;
}

const ROW = /^\|\s*D(\d+)\s*\|([^|]*)\|/;

/** Rows of the decision index table: the first table whose rows start with a D ID. */
export function decisionRows(doc: Doc): { id: number; title: string; line: number; raw: string }[] {
  const out: { id: number; title: string; line: number; raw: string }[] = [];
  doc.lines.forEach((l, i) => {
    const m = doc.fenced[i] ? null : l.match(ROW);
    if (m) out.push({ id: Number(m[1]), title: (m[2] ?? "").trim(), line: i + 1, raw: l });
  });
  return out;
}

export function isSymlinkTo(abs: string, target: string): boolean {
  try {
    return lstatSync(abs).isSymbolicLink() && readlinkSync(abs) === target;
  } catch {
    return false;
  }
}
