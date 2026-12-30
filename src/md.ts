// Line-level markdown parsing: fences, headings, inline code spans and links.

export type Heading = { level: number; text: string; line: number };
export type Span = { text: string; line: number };
type Fence = { line: number; rows: Span[]; closed: boolean };

export type Doc = {
  lines: string[];
  /** true for lines inside or delimiting a fenced code block */
  fenced: boolean[];
  headings: Heading[];
  /** inline code spans outside fences */
  ticks: Span[];
  /** markdown link targets outside fences and inline code */
  links: Span[];
  flows: Fence[];
  traits: Fence[];
  mermaid: number;
};

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const TICK = /`([^`]+)`/g;
const LINK = /!?\[[^\]]*\]\((<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\)/g;

export function parseDoc(text: string): Doc {
  const lines = text.split("\n");
  const fenced: boolean[] = [];
  const headings: Heading[] = [];
  const ticks: Span[] = [];
  const links: Span[] = [];
  const flows: Fence[] = [];
  const traits: Fence[] = [];
  let block: Fence | undefined;
  let open = "";
  let mermaid = 0;
  lines.forEach((line, i) => {
    const f = line.match(FENCE);
    if (f) {
      const marker = f[1] ?? "";
      if (!open) {
        open = marker;
        const tag = f[2]?.trim();
        if (tag === "flow" || tag === "trait") {
          block = { line: i + 1, rows: [], closed: false };
          (tag === "flow" ? flows : traits).push(block);
        }
        if ((f[2] ?? "").trim().startsWith("mermaid")) mermaid++;
        fenced.push(true);
        return;
      }
      // a closing fence uses the same character, at least as long, with no info string
      if (marker[0] === open[0] && marker.length >= open.length && !(f[2] ?? "").trim()) {
        if (block) block.closed = true;
        block = undefined;
        open = "";
        fenced.push(true);
        return;
      }
    }
    fenced.push(open !== "");
    if (block && line.trim()) block.rows.push({ text: line.trim(), line: i + 1 });
    if (open) return;
    const h = line.match(HEADING);
    if (h) headings.push({ level: (h[1] ?? "").length, text: h[2] ?? "", line: i + 1 });
    for (const m of line.matchAll(TICK)) ticks.push({ text: m[1] ?? "", line: i + 1 });
    for (const m of line.replace(TICK, "").matchAll(LINK)) {
      links.push({ text: (m[1] ?? "").replace(/^<|>$/g, ""), line: i + 1 });
    }
  });
  return { lines, fenced, headings, ticks, links, flows, traits, mermaid };
}

/** Text outside fences and inline code, per line (1-based line numbers). */
export function proseLines(doc: Doc): Span[] {
  return doc.lines
    .map((l, i) => ({ text: doc.fenced[i] ? "" : l.replace(TICK, ""), line: i + 1 }))
    .filter((s) => s.text);
}

/** GitHub-style heading anchor. */
export function slug(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
}

/** The heading's text up to the next heading of the same or higher level. */
export function sectionText(doc: Doc, h: Heading): string {
  const next = doc.headings.find((o) => o.line > h.line && o.level <= h.level);
  return doc.lines.slice(h.line - 1, next ? next.line - 1 : undefined).join("\n");
}

/** Rough token count: 4 ASCII characters per token, one token per wide (CJK) character. */
export function tokens(text: string): number {
  let ascii = 0;
  let wide = 0;
  for (const ch of text) {
    if ((ch.codePointAt(0) ?? 0) > 0x2e80) wide++;
    else ascii++;
  }
  return Math.ceil(ascii / 4) + wide;
}
