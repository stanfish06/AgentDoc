// HTML docs: free-form files under the docs folder. Parsing only collects what other docs can
// cite (ids and data-ref targets) and what the file points at (href, src, <code> paths).
import { parse, type DefaultTreeAdapterTypes as Tree } from "parse5";
import { type Span } from "./md.ts";

/** An element declared as a reference target: `id` is its address, `data-ref` an optional label. */
export type Ref = {
  id: string;
  title: string;
  line: number;
  /** source offsets of the element, start tag to end tag */
  start: number;
  end: number;
};
/** A span with the id of the nearest enclosing reference target, when there is one. */
export type HtmlSpan = Span & { ref?: string };
export type HtmlLink = HtmlSpan & { asset?: "script" | "stylesheet" };

export type HtmlDoc = {
  source: string;
  /** every id in the file with how many elements carry it */
  ids: Map<string, number>;
  refs: Ref[];
  /** lines of data-ref elements that have no id */
  unnamed: number[];
  /** href and src values */
  links: HtmlLink[];
  /** text of <code> elements outside <pre> */
  ticks: HtmlSpan[];
  /** text outside script, style, code, pre and textarea, per line */
  prose: Span[];
  /** a <base href> element changes what relative links mean, so they are not resolved */
  hasBase: boolean;
};

const NOT_PROSE = new Set(["script", "style", "code", "pre", "textarea"]);

const attr = (el: Tree.Element, name: string) => el.attrs.find((a) => a.name === name)?.value;

function textOf(node: Tree.Node): string {
  if ("value" in node) return node.value;
  return "childNodes" in node ? node.childNodes.map(textOf).join("") : "";
}

export function parseHtml(source: string): HtmlDoc {
  const doc: HtmlDoc = {
    source,
    ids: new Map(),
    refs: [],
    unnamed: [],
    links: [],
    ticks: [],
    prose: [],
    hasBase: false,
  };

  const visit = (node: Tree.Node, quiet: boolean, pre: boolean, ref: string | undefined) => {
    if (node.nodeName === "#text") {
      const loc = node.sourceCodeLocation;
      if (quiet || !loc) return;
      // split the source text, not the decoded value: a character reference such as &#10;
      // decodes to a newline that is not a line of the file
      source
        .slice(loc.startOffset, loc.endOffset)
        .split("\n")
        .forEach((text, i) => {
          if (text.trim()) doc.prose.push({ text, line: loc.startLine + i });
        });
      return;
    }
    if (!("childNodes" in node)) return;
    // elements the parser adds (html, head, body) and the document itself have no tag in the source
    const loc = "tagName" in node ? node.sourceCodeLocation : undefined;
    if ("tagName" in node && loc) {
      const tag = node.tagName;
      const id = attr(node, "id");
      if (id) doc.ids.set(id, (doc.ids.get(id) ?? 0) + 1);
      const title = attr(node, "data-ref");
      if (title !== undefined) {
        if (id) {
          doc.refs.push({
            id,
            title: title.trim(),
            line: loc.startLine,
            start: loc.startOffset,
            end: loc.endOffset,
          });
          ref = id;
        } else doc.unnamed.push(loc.startLine);
      }
      // only <base href> changes how relative links resolve; <base target> does not
      if (tag === "base") doc.hasBase ||= attr(node, "href") !== undefined;
      else
        for (const a of node.attrs) {
          if ((a.name !== "href" && a.name !== "src") || !a.value.trim()) continue;
          const key = a.prefix ? `${a.prefix}:${a.name}` : a.name;
          const rel = (attr(node, "rel") ?? "").toLowerCase().split(/\s+/);
          let asset: HtmlLink["asset"];
          if (tag === "script") asset = "script";
          else if (tag === "link" && rel.includes("stylesheet")) asset = "stylesheet";
          doc.links.push({
            text: a.value.trim(),
            line: loc.attrs?.[key]?.startLine ?? loc.startLine,
            ...(ref ? { ref } : {}),
            ...(asset ? { asset } : {}),
          });
        }
      if (tag === "code" && !pre) {
        const text = textOf(node).trim();
        if (text) doc.ticks.push({ text, line: loc.startLine, ...(ref ? { ref } : {}) });
      }
      // <template> content is inert: its ids and links are not in the page
      if (tag === "template") return;
      quiet ||= NOT_PROSE.has(tag);
      pre ||= tag === "pre";
    }
    for (const c of node.childNodes) visit(c, quiet, pre, ref);
  };
  visit(parse(source, { sourceCodeLocationInfo: true }), false, false, undefined);
  return doc;
}

/** The reference target with this id. The data-ref title is a label, never an address. */
export const findRef = (doc: HtmlDoc, id: string): Ref | undefined =>
  doc.refs.find((r) => r.id === id);

/** The element's source, start tag to end tag. */
export const refSource = (doc: HtmlDoc, ref: Ref) => doc.source.slice(ref.start, ref.end);
