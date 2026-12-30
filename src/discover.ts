import {
  type Anchor,
  type Atom,
  type ClaimSection,
  type Decision,
  type FunDecl,
  parseClaims,
} from "./claim.ts";
import { collectFlows } from "./flow.ts";
import { type Doc, type Heading, sectionText, slug } from "./md.ts";
import { decisionRecords } from "./refs.ts";
import { isMarkdown, type Repo } from "./repo.ts";

type Source = { id: string; title: string; file: string; line: number };
export type Candidate =
  | (Source & {
      kind: "decision";
      passage: string;
      claim?: Decision;
      sections: ClaimSection[];
      anchors: Anchor[];
      funs: FunDecl[];
    })
  | (Source & { kind: "testing" | "module-rule"; passage: string })
  | ReturnType<typeof flowCandidates>[number];

// Preserve the author's wording. Fences are parsed separately and must not become
// live claims, flows or traits if someone saves the report under docs/.
function passage(doc: Doc, heading: Heading): string {
  return sectionText(doc, heading)
    .split("\n")
    .slice(1)
    .filter((_, i) => !doc.fenced[heading.line + i])
    .join("\n")
    .trim();
}

function flowCandidates(repo: Repo) {
  // A model can be documented across files. Keep the validated rows together
  // without treating a nearby claim as a dependency on the model.
  // collectFlows reports unclosed fences but still parses their unfinished rows.
  const flows = collectFlows(
    {
      ...repo,
      doc(file) {
        const doc = repo.doc(file);
        return { ...doc, flows: doc.flows.filter((block) => block.closed) };
      },
    },
    [],
  );
  return [...flows].flatMap(([model, flow]) => {
    if (!flow.dispositions.length) return [];
    return [
      {
        kind: "flow" as const,
        id: `flow:${model}`,
        title: model,
        file: flow.file,
        line: flow.line,
        dispositions: flow.dispositions,
      },
    ];
  });
}

export function discover(repo: Repo): { candidates: Candidate[] } {
  const { designDoc, docsDir, langs } = repo.cfg;
  const mirrors = langs.slice(1).map((lang) => `.${lang}.md`);
  const files = repo.files.filter((f) => !mirrors.some((suffix) => f.endsWith(suffix)));
  const candidates: Candidate[] = [];

  if (files.includes(designDoc)) {
    const design = repo.doc(designDoc);
    const parts = files.filter(isMarkdown).map((file) => {
      const doc = repo.doc(file);
      const headings = new Set(doc.headings.map((h) => h.text));
      const parsed = parseClaims(file, doc.lines.join("\n"), headings);
      parsed.theory.sections = parsed.theory.sections.filter((s) => headings.has(s.title));
      return parsed;
    });
    const claims = parts.flatMap((p) => p.theory.decisions);
    const replaced = new Set(claims.flatMap((d) => d.replaces.map((r) => r.id)));
    const sections = parts.flatMap((p) => p.theory.sections);
    // The same section title can be used by several claim blocks in one file.
    const anchors = parts.flatMap(({ theory, anchors }) =>
      anchors.map((a) => ({
        anchor: a,
        owner:
          a.section && theory.sections.findLast((s) => s.line < a.line && s.title === a.section),
      })),
    );
    const funs = parts.flatMap((p) => p.theory.funs);

    for (const [n, { title, heading }] of decisionRecords(design)) {
      const id = `D${n}`;
      if (replaced.has(id)) continue;
      const claim = claims.find((d) => d.id === id);
      const text = passage(design, heading);
      if (!claim && text.includes("TODO(fill)")) continue;
      const linked = sections.filter((s) => s.depends.some((d) => d.id === id));
      const clauses = claim ? [...claim.infer, ...claim.require] : [];
      const atoms = [
        ...clauses.flatMap((clause) => [...clause.body, clause.head]),
        ...(claim?.forbid ?? []),
        ...linked.flatMap((s) => [...s.given, ...s.fact, ...s.conclude]),
      ];
      candidates.push({
        kind: "decision",
        id,
        title,
        file: designDoc,
        line: heading.line,
        passage: text,
        ...(claim && { claim }),
        sections: linked,
        anchors: anchors
          .filter(
            ({ anchor, owner }) => anchor.decision === id || (owner && linked.includes(owner)),
          )
          .map(({ anchor }) => anchor),
        funs: funs.filter((f) =>
          atoms.some((a) => f.pred === a.pred && f.key + 1 === a.args.length),
        ),
      });
    }
  }

  candidates.push(...flowCandidates({ ...repo, files }));
  const testing = `${docsDir}/testing.md`;
  for (const file of [testing, ...repo.modules.map((m) => `${m}/AGENTS.md`)]) {
    if (!files.includes(file)) continue;
    const doc = repo.doc(file);
    for (const h of doc.headings) {
      if (h.level !== 2 || (file !== testing && !/^rules$/i.test(h.text))) continue;
      const text = passage(doc, h);
      if (!text || text.includes("TODO(fill)")) continue;
      candidates.push({
        kind: file === testing ? "testing" : "module-rule",
        id: `${file}#${slug(h.text)}`,
        title: h.text,
        file,
        line: h.line,
        passage: text,
      });
    }
  }
  return { candidates };
}

function atomText(a: Atom): string {
  const args = a.args.map((t) => ("v" in t ? `?${t.v}` : JSON.stringify(t.c)));
  return `${a.pred}(${args.join(", ")})`;
}

export function formatCandidates(report: ReturnType<typeof discover>): string {
  const out = [
    "# Trait candidates",
    "",
    "Source material for review. Local claims and handlers need verification in the receiving project.",
  ];
  if (!report.candidates.length) out.push("", "No candidates found.");
  for (const c of report.candidates) {
    out.push(
      "",
      `## ${c.kind === "decision" ? c.id + ". " : ""}${c.title}`,
      "",
      `${c.kind} from \`${c.file}:${c.line}\``,
      "",
    );
    if (c.kind === "flow") {
      for (const d of c.dispositions) {
        const evidence =
          d.kind === "handled" ? `handled by \`${d.path}\`` : `skipped because ${d.reason}`;
        out.push(`- \`${d.predicate}\` ${evidence}`);
      }
      continue;
    }
    if (c.passage) out.push(...c.passage.split("\n").map((line) => (line ? `> ${line}` : ">")));
    if (c.kind === "decision") {
      if (c.claim || c.sections.length || c.anchors.length) out.push("");
      if (c.claim) {
        for (const op of ["infer", "require"] as const) {
          for (const rule of c.claim[op]) {
            const body = rule.body.map(atomText).join(" and ");
            out.push(`- \`${op} ${body ? body + " => " : ""}${atomText(rule.head)}\``);
          }
        }
        for (const atom of c.claim.forbid) out.push(`- \`forbid ${atomText(atom)}\``);
      }
      for (const s of c.sections)
        out.push(
          `- ${s.title} in \`${s.file}:${s.line}\` depends on ${s.depends.map((d) => d.id).join(", ")}`,
        );
      const pointers = c.anchors.map(
        (a) => `- \`${a.path}\`${a.needle ? ` containing \`${a.needle}\`` : ""}`,
      );
      out.push(...new Set(pointers));
    }
  }
  return out.join("\n").trimEnd();
}
