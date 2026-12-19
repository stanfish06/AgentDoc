// References that docs make to files, sections and decision records. Shared by check and walk.
import { lstatSync, readlinkSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { type Doc, type Heading } from "./md.ts";
import { type Repo } from "./repo.ts";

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

const SECTION_LIST = /`([^`\s]+\.md)`\s*\(([^)]+)\)/g;
const SECTION_IN = /\b([A-Z][\w-]*(?: (?:[a-z][\w-]*))*) in `([^`\s]+\.md)`/g;
const NOT_HEADING =
  /^(D\d+|Read|See|Details|Notes?|More|Defined|Listed|Described|Documented|Stated|It|This|That)\b/;
const TRAILING_NOUN = / (table|section|list|diagram|chapter)$/;

/**
 * Section citations. Strict: `path.md` (A, B and C) lists headings of path.md.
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
      // headings start with a capital; "(both languages)" or "(sizes, colour)" is prose
      if (!items.every((s) => /^[A-Z]/.test(s) && !/\bD\d+\b/.test(s))) continue;
      out.push({
        line: i + 1,
        target,
        resolved: resolvePath(repo, file, target),
        items,
        strict: true,
      });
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
