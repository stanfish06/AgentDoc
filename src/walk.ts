// The walk test: what an agent loads to work in one module.
import { basename } from "node:path";
import { findRef, refSource } from "./html.ts";
import { sectionText, tokens } from "./md.ts";
import {
  decisionRecords,
  decisionRefs,
  findHeadings,
  htmlTick,
  linkTarget,
  pathLike,
  resolvePath,
  sectionRefs,
} from "./refs.ts";
import { isHtmlDoc, isMarkdown, type Repo } from "./repo.ts";

export type Part = { label: string; tokens: number };
export type Route = { entry: string; total: number; parts: Part[]; over: boolean };

/**
 * For each non-root AGENTS.md: root AGENTS.md + the module AGENTS.md + what it cites.
 * Cited sections count as the section text, cited decision IDs as their records,
 * and any other cited .md file (other than an AGENTS.md) as the whole file. An HTML doc counts
 * as the source of each cited reference target, or as the whole file when none is named.
 */
export function walk(repo: Repo): Route[] {
  const { cfg } = repo;
  const rootText = repo.exists("AGENTS.md") ? repo.doc("AGENTS.md").lines.join("\n") : "";
  const design = repo.exists(cfg.designDoc) ? repo.doc(cfg.designDoc) : undefined;
  const records = design ? decisionRecords(design) : new Map();
  const entries = repo.files.filter((f) => basename(f) === "AGENTS.md" && f !== "AGENTS.md");

  return entries.map((entry) => {
    const doc = repo.doc(entry);
    const parts: Part[] = [
      { label: "AGENTS.md", tokens: tokens(rootText) },
      { label: entry, tokens: tokens(doc.lines.join("\n")) },
    ];
    const bySection = new Set<string>();

    const addRef = (file: string, item: string) => {
      const target = repo.html(file);
      const r = findRef(target, item);
      // a target that is gone leaves the page to count whole; check reports the miss
      if (!r) return;
      bySection.add(file);
      const label = `${file} § ${r.id}`;
      if (!parts.some((p) => p.label === label))
        parts.push({ label, tokens: tokens(refSource(target, r)) });
    };

    for (const ref of sectionRefs(repo, entry, doc)) {
      if (!ref.resolved) continue;
      if (isHtmlDoc(repo, ref.resolved)) {
        for (const item of ref.items) addRef(ref.resolved, item);
        continue;
      }
      if (!isMarkdown(ref.resolved)) continue;
      bySection.add(ref.resolved);
      const target = repo.doc(ref.resolved);
      for (const item of ref.items) {
        for (const h of findHeadings(target, item) ?? []) {
          const label = `${ref.resolved} § ${h.text}`;
          if (!parts.some((p) => p.label === label))
            parts.push({ label, tokens: tokens(sectionText(target, h)) });
        }
      }
    }

    const ids = [...new Set(decisionRefs(doc.lines, doc.fenced).map((r) => r.id))].filter((id) =>
      records.has(id),
    );
    if (design && ids.length) {
      bySection.add(cfg.designDoc);
      const text = ids.map((id) => sectionText(design, records.get(id).heading)).join("\n");
      parts.push({
        label: `${cfg.designDoc} records ${ids.map((i) => "D" + i).join(" ")}`,
        tokens: tokens(text),
      });
    }

    // HTML docs named by a code span or a link: one target each, else the whole page
    const pages = [
      ...doc.ticks.map((t) => htmlTick(repo, entry, t.text)),
      ...doc.links.map((l) => linkTarget(entry, l.text)),
    ].filter((t) => t !== undefined && isHtmlDoc(repo, t.target) && repo.exists(t.target));
    for (const t of pages) if (t?.anchor) addRef(t.target, t.anchor);

    const whole = new Set<string>();
    for (const t of pages) if (t && !bySection.has(t.target)) whole.add(t.target);
    for (const t of doc.ticks) {
      const p = pathLike(repo, entry, t.text) ?? (t.text.endsWith(".md") ? t.text : undefined);
      const r = p && resolvePath(repo, entry, p);
      if (!r || !isMarkdown(r)) continue;
      if (basename(r) === "AGENTS.md" || bySection.has(r) || r === entry) continue;
      whole.add(r);
    }
    for (const r of whole) {
      const text = isMarkdown(r) ? repo.doc(r).lines.join("\n") : repo.html(r).source;
      parts.push({ label: `${r} (whole file)`, tokens: tokens(text) });
    }

    const total = parts.reduce((s, p) => s + p.tokens, 0);
    return { entry, total, parts, over: total > cfg.walkMaxTokens };
  });
}
