// The walk test: what an agent loads to work in one module.
import { basename } from "node:path";
import { sectionText, tokens } from "./md.ts";
import {
  decisionRecords,
  decisionRefs,
  findHeadings,
  pathLike,
  resolvePath,
  sectionRefs,
} from "./refs.ts";
import { type Repo } from "./repo.ts";

export type Part = { label: string; tokens: number };
export type Route = { entry: string; total: number; parts: Part[]; over: boolean };

/**
 * For each non-root AGENTS.md: root AGENTS.md + the module AGENTS.md + what it cites.
 * Cited sections count as the section text, cited decision IDs as their records,
 * and any other cited .md file (other than an AGENTS.md) as the whole file.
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

    for (const ref of sectionRefs(repo, entry, doc)) {
      if (!ref.resolved?.endsWith(".md")) continue;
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

    const whole = new Set<string>();
    for (const t of doc.ticks) {
      const p = pathLike(repo, entry, t.text) ?? (t.text.endsWith(".md") ? t.text : undefined);
      const r = p && resolvePath(repo, entry, p);
      if (!r?.endsWith(".md") || basename(r) === "AGENTS.md" || bySection.has(r) || r === entry)
        continue;
      whole.add(r);
    }
    for (const r of whole)
      parts.push({ label: `${r} (whole file)`, tokens: tokens(repo.doc(r).lines.join("\n")) });

    const total = parts.reduce((s, p) => s + p.tokens, 0);
    return { entry, total, parts, over: total > cfg.walkMaxTokens };
  });
}
