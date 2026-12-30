import { spawnSync } from "node:child_process";
import type { Finding } from "./check.ts";
import type { Repo } from "./repo.ts";
import { collectTraits, decodeCatalog, selectTraits, type Catalog } from "./trait.ts";

export function distill(repo: Repo, ids: string[]): Catalog {
  const findings: Finding[] = [];
  const traits = collectTraits(repo, findings);
  if (findings.length)
    throw new Error(findings.map((f) => `${f.file}:${f.line}  ${f.message}`).join("\n"));
  const selected = selectTraits(traits, ids);
  // Do not export remote URLs, which may contain credentials.
  const git = (...args: string[]) =>
    spawnSync("git", args, { cwd: repo.root, encoding: "utf8" }).stdout?.trim();
  const head = repo.isGit && git("rev-parse", "--verify", "HEAD");
  const dirty =
    head &&
    git(
      "status",
      "--porcelain",
      "--",
      ...new Set(selected.flatMap((t) => t.evidence.map((e) => ":(literal)" + e.path))),
    );
  return decodeCatalog({
    schemaVersion: 1,
    source: {
      repository: repo.cfg.name.replace(/[^a-zA-Z0-9._@+-]+/g, "-") || "project",
      revision: head ? head + (dirty ? "-dirty" : "") : "working-tree",
    },
    traits: selected,
  });
}

export function formatCatalog({ source, traits }: Catalog): string {
  const lines = [
    `# Traits from ${source.repository}`,
    "",
    `Source revision \`${source.revision}\``,
  ];
  if (!traits.length)
    lines.push("", "No reviewed traits. Run `agentdoc distill --discover` to find candidates.");
  for (const t of traits) {
    lines.push(
      "",
      `## ${t.title}`,
      "",
      `\`${t.id}@${t.version}\`  ${t.check.kind}`,
      "",
      t.rule,
      "",
      `**When to use it**  \n${t.appliesWhen}`,
      "",
      `**Trade-off**  \n${t.cost}`,
    );
    if (t.requires.length) lines.push("", "Requires " + t.requires.join(", "));
    const inputs = Object.entries(t.inputs);
    if (inputs.length)
      lines.push(
        "",
        "### Local inputs",
        "",
        ...inputs.map(([name, type]) => `- \`${name}\` (${type})`),
      );
    lines.push(
      "",
      "### Adoption",
      "",
      ...t.adoption.map((step, i) => `${i + 1}. ${step}`),
      "",
      "### Counterexample",
      "",
      t.counterexample.change,
      "",
      `**Expected result**  \n${t.counterexample.expect}`,
      "",
      "### Evidence",
      "",
      ...t.evidence.map(
        (e) =>
          `- \`${e.path}${e.line ? ":" + e.line : ""}\`${e.section ? " " + e.section : ""}${e.decision ? " " + e.decision : ""}`,
      ),
    );
  }
  return lines.join("\n");
}
