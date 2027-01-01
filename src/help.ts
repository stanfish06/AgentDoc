import pkg from "../package.json";

type Row = readonly [string, string];
export const commands = [
  ["init", "Scaffold project documentation"],
  ["check", "Check docs, call stacks, Lean claims, proofs and TLA+ coverage"],
  ["walk", "Count tokens along each documentation route"],
  ["map", "Show code references and state handlers"],
  ["distill", "Discover candidates or export reviewed traits"],
  ["adopt", "Inspect a catalog, plan a transfer or apply reviewed changes"],
  ["add module", "Register a module and write its entry file"],
  ["add decision", "Record a design decision"],
  ["add doc", "Create a Markdown or HTML document"],
  ["add model", "Create a TLA+ model, configuration and flow fence"],
  ["read", "Print a document, section or HTML target"],
  ["intake", "Record conflicts from a specification"],
  ["index", "Rebuild the decision table"],
  ["skill", "Print the project skill"],
  ["skill install", "Install the skill in the project"],
] as const;

type Command = (typeof commands)[number][0];
const usage: Record<Command, string> = {
  init: "[--name NAME] [--summary TEXT] [--module PATH=STACK]... [--lang LANGS] [--yes]",
  check: "[DIR] [--walk] [--math] [--json] [--lang LANGS]",
  walk: "[DIR] [--json]",
  map: "[DIR] [--json]",
  distill: "[DIR] [--discover | --schema | --select ID] [--json]",
  adopt: "(CATALOG [--select ID] [--bind KEY=VALUE] | --plan FILE [--apply]) [--json]",
  "add module": "<PATH> [--stack STACK]",
  "add decision": "<TITLE> [--instead-of ALTERNATIVE]",
  "add doc": "<MODULE-TOPIC> [--html] | callstacks",
  "add model": "<NAME>",
  read: "<DOC>[#REF]",
  intake: "<SPEC>",
  index: "",
  skill: "",
  "skill install": "",
};

const directory: Row = ["DIR", "Project directory (default: current directory)"];
const document: Row = ["DOC[#REF]", "File with an optional section or HTML target ID"];
const spec: Row = ["SPEC", "Specification file for intake"];
const argumentsByCommand: Partial<Record<Command, Row>> = {
  check: directory,
  walk: directory,
  map: directory,
  distill: directory,
  adopt: ["CATALOG", "JSON catalog exported by distill --json"],
  read: document,
  intake: spec,
  "add module": ["PATH", "Module directory relative to the project root"],
  "add decision": ["TITLE", "Decision title, quoted if it contains spaces"],
  "add doc": ["MODULE-TOPIC", "Module document, e.g. api-auth, or callstacks for critical paths"],
  "add model": [
    "NAME",
    "TLA+ module name, e.g. JobFlow. Use letters, digits and underscores. Start with a letter.",
  ],
};

const flags: Row[] = [
  ["--name NAME", "Name the project (init)"],
  ["--summary TEXT", "Describe the project (init)"],
  ["--module PATH=STACK", "Register a module, repeatable (init)"],
  ["--stack STACK", "Set the module stack (add module)"],
  ["--instead-of ALT", "Record the alternative (add decision)"],
  ["--html", "Create an HTML page (add doc)"],
  ["--dir DIR", "Select the project directory"],
  ["--json", "Print one JSON document"],
  ["--discover", "List candidates for review instead of exporting traits"],
  ["--schema", "Print the catalog JSON Schema"],
  ["--select ID", "Select a trait and its dependencies, repeatable"],
  ["--bind KEY=VALUE", "Set an input by name or ID:name, repeatable"],
  ["--plan FILE", "Preview the filled JSON plan against the target"],
  ["--apply", "Write a checked plan to the target"],
  ["--walk", "Include route budgets in check"],
  ["--math", "Run Lean proof code in a trusted project (check)"],
  ["--lang LANGS", "Set languages, e.g. en,zh (init, check)"],
  ["-y, --yes", "Skip setup prompts (init)"],
  ["-h, --help", "Show help"],
  ["--version", "Print the installed version"],
];

export function formatHelp(args: string[], columns: number, color: boolean): string {
  const paint = (code: string, text: string) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
  const heading = (s: string) => paint("1;33", s);
  const label = (s: string) => paint("1;32", s);
  const width = Math.min(columns || 80, 100);
  const out: string[] = [];
  const section = (title: string, rows: readonly Row[]) => {
    out.push("", heading(title + ":"));
    const pad = Math.max(...rows.map(([key]) => key.length)) + 4;
    for (const [key, description] of rows) {
      let line = "  " + label(key);
      let length = key.length + 2;
      const indent = width - pad < 22 ? 4 : pad;
      if (indent < pad) {
        out.push(line);
        line = "";
        length = 0;
      }
      for (const word of description.split(" ")) {
        if (length > indent && length + 1 + word.length > width) {
          out.push(line);
          line = "";
          length = 0;
        }
        const gap = Math.max(1, indent - length);
        line += " ".repeat(gap) + word;
        length += gap + word.length;
      }
      out.push(line);
    }
  };

  const selected = commands.find(([cmd]) => cmd === args.join(" "));
  const group = args.length === 1 && args[0] === "add";
  const command = selected?.[0];
  const wrap = (line: string, indent = 2) => {
    const words = line.trimStart().split(" ");
    let current = line.slice(0, line.length - line.trimStart().length);
    for (const word of words) {
      if (current && current.length + word.length + 1 > width) {
        out.push(current);
        current = " ".repeat(indent) + word;
      } else current += (current.trim() ? " " : "") + word;
    }
    out.push(current);
  };
  wrap(command ? selected[1] : `agentdoc ${pkg.version}  Check and scaffold project docs`);
  out.push("");
  const syntax = command
    ? usage[command]
    : group
      ? "<TYPE> [ARGUMENTS] [FLAGS]"
      : "<COMMAND> [ARGUMENTS] [FLAGS]";
  const invocation = command ? "agentdoc " + command : group ? "agentdoc add" : "agentdoc";
  const prefix = heading("Usage:") + " " + label(invocation);
  if (7 + invocation.length + 1 + syntax.length <= width)
    out.push(prefix + (syntax ? " " + paint("35", syntax) : ""));
  else {
    out.push(prefix);
    const start = out.length;
    wrap("  " + syntax);
    for (let i = start; i < out.length; i++) out[i] = paint("35", out[i]!);
  }
  if (!command)
    section("Commands", group ? commands.filter(([k]) => k.startsWith("add ")) : commands);
  if (command) {
    const argument = argumentsByCommand[command];
    if (argument) section("Arguments", [argument]);
  } else if (group) {
    section(
      "Arguments",
      commands.filter(([k]) => k.startsWith("add ")).map(([k]) => argumentsByCommand[k]!),
    );
  } else {
    section("Arguments", [directory, document, spec]);
  }
  if (command === "add model") {
    out.push("");
    wrap("Edit the generated model and replace pending flow rows.");
    wrap('  handled Running at src/job.ts "function run"');
    wrap('  skipped Done "The job has finished"');
  }
  const relevant =
    !command && !group
      ? flags.filter(
          ([key]) =>
            ![
              "--discover",
              "--schema",
              "--plan",
              "--apply",
              "--bind",
              "--select",
              "--name",
              "--module",
              "--summary",
              "--instead-of",
              "--stack",
              "--html",
            ].includes(key.split(" ")[0]!),
        )
      : flags.filter(
          ([key]) =>
            key === "--dir DIR" ||
            key.includes("--help") ||
            syntax.includes(key.split(" ")[0]!) ||
            (command === "init" && key.includes("--yes")),
        );
  section("Flags", relevant);
  const examples: Record<Command, string> = {
    init: "init --name demo --module api=Go --yes",
    check: "check --walk --json",
    walk: "walk --json",
    map: "map --json",
    distill: "distill --json > traits.json",
    adopt: "adopt traits.json --select cli/command-coverage --json > plan.json",
    "add module": "add module api --stack Go",
    "add decision": 'add decision "Use PostgreSQL" --instead-of MySQL',
    "add model": "add model JobFlow",
    "add doc": "add doc api-auth",
    read: "read docs/architecture.md",
    intake: "intake spec.md",
    index: "index",
    skill: "skill",
    "skill install": "skill install",
  };
  out.push("", heading("Examples:"));
  const samples = command
    ? [examples[command]]
    : group
      ? [examples["add module"], examples["add model"]]
      : [examples["add model"], "check --walk", examples.map];
  if (command === "adopt") samples.push("adopt --plan plan.json", "adopt --plan plan.json --apply");
  if (command === "distill") samples.unshift("distill --discover");
  for (const example of samples) {
    const start = out.length;
    wrap("  $ agentdoc " + example, 4);
    out[start] = out[start]!.replace("$", paint("36", "$"));
  }
  if (!command && !group) {
    out.push("");
    wrap("Run agentdoc <command> --help for command flags.");
  }
  return out.join("\n");
}

export function printHelp(args: string[], stream: NodeJS.WriteStream = process.stdout) {
  const color = !!stream.isTTY && !process.env.NO_COLOR && process.env.TERM !== "dumb";
  stream.write(formatHelp(args, stream.columns, color) + "\n");
}
