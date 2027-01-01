import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type ts from "typescript-api";
import type { Repo } from "./repo.ts";

export type SourceGraph = {
  nodes: Map<
    string,
    { id: string; line: number; signature: string; nameStart: number; nameEnd: number }[]
  >;
  edges: { from: string; to: string }[];
  errors: { file: string; line: number; message: string }[];
};

export const isSource = (file: string) =>
  /\.(?:[cm]?[jt]s|[jt]sx)$/.test(file) && !/\.d\.[cm]?ts$/.test(file);

/** Resolve calls from source independently of the paths asserted by the docs. */
export function sourceGraph(repo: Repo, files: string[]): SourceGraph {
  const graph: SourceGraph = { nodes: new Map(), edges: [], errors: [] };
  if (!files.some(isSource)) return graph;

  // Keep compiler startup out of commands and projects that never inspect JS or TS.
  const ts: typeof import("typescript-api") = require("typescript-api");
  const root = resolve(repo.root);
  const sources = new Map(repo.files.filter(isSource).map((f) => [resolve(root, f), f]));
  const roots = [...new Set(files.map((f) => resolve(root, f)))].filter((f) => sources.has(f));

  // A closed compiler host follows local imports but never loads plugins, ambient
  // libraries, symlinks or files outside the repository scan.
  const host: ts.CompilerHost = {
    getCurrentDirectory: () => root,
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    getDefaultLibFileName: () => "",
    writeFile: () => {},
    fileExists: (name) => sources.has(name),
    readFile: (name) => (sources.has(name) ? readFileSync(name, "utf8") : undefined),
    getSourceFile(name, target) {
      const text = host.readFile(name);
      return text === undefined ? undefined : ts.createSourceFile(name, text, target, true);
    },
  };
  const program = ts.createProgram(
    roots.sort(),
    {
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      moduleDetection: ts.ModuleDetectionKind.Force,
      jsx: ts.JsxEmit.Preserve,
      allowJs: true,
      allowImportingTsExtensions: true,
      noEmit: true,
      noLib: true,
      types: [],
    },
    host,
  );
  const checker = program.getTypeChecker();
  const ids = new Map<ts.Node, string>();
  const calls = new Map<string, (ts.CallExpression | ts.NewExpression)[]>();

  function wrapper(node: ts.Node) {
    return (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isTypeAssertionExpression(node)
    );
  }

  function binding(node: ts.Expression) {
    let outer = node;
    while (wrapper(outer.parent)) outer = outer.parent;
    const parent = outer.parent;
    return ts.isVariableDeclaration(parent) ||
      ts.isPropertyAssignment(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isExportAssignment(parent)
      ? parent
      : node;
  }

  function nameOf(node: ts.Node): string | undefined {
    if (ts.isExportAssignment(node)) return "default";
    if (ts.isObjectLiteralExpression(node) || ts.isClassExpression(node)) {
      const owner = binding(node);
      if (owner !== node) return nameOf(owner);
    }
    if (ts.isConstructorDeclaration(node)) {
      const owner = nameOf(node.parent);
      return owner && `${owner}.constructor`;
    }
    if (ts.isClassLike(node) || ts.isFunctionDeclaration(node)) return node.name?.text ?? "default";
    if (ts.isFunctionExpression(node)) return node.name?.text;
    if (ts.isVariableDeclaration(node))
      return ts.isIdentifier(node.name) ? node.name.text : undefined;
    if (
      ts.isMethodDeclaration(node) ||
      ts.isPropertyAssignment(node) ||
      ts.isPropertyDeclaration(node)
    ) {
      const owner = nameOf(node.parent);
      if (owner && !ts.isComputedPropertyName(node.name)) return `${owner}.${node.name.text}`;
    }
  }

  for (const source of program.getSourceFiles()) {
    const file = sources.get(source.fileName);
    if (!file) continue;
    // A recovered syntax tree may contain missing or invented calls. Report
    // invalid transitively imported files too, even if they have no doc anchor.
    const error = program.getSyntacticDiagnostics(source)[0];
    if (error) {
      graph.errors.push({
        file,
        line: source.getLineAndCharacterOfPosition(error.start ?? 0).line + 1,
        message: ts.flattenDiagnosticMessageText(error.messageText, "\n"),
      });
      continue;
    }
    const visit = (node: ts.Node, caller?: string) => {
      // A nested function gets its own calls even when it has no anchorable name.
      if (ts.isFunctionLike(node)) {
        if (!("body" in node) || !node.body) return;
        const decl =
          ts.isArrowFunction(node) || ts.isFunctionExpression(node) ? binding(node) : node;
        const name = nameOf(decl);
        const header =
          ts.isVariableDeclaration(decl) &&
          ts.isVariableDeclarationList(decl.parent) &&
          decl.parent.declarations[0] === decl &&
          ts.isVariableStatement(decl.parent.parent)
            ? decl.parent.parent
            : decl;
        const start = header.getStart(source);
        const key = `${file}#${name ?? "<anonymous>"}`;
        const position = source.getLineAndCharacterOfPosition(start);
        const line = position.line + 1;
        caller = `${file}:${line}:${position.character + 1}#${name ?? "<anonymous>"}`;
        ids.set(node, caller);
        ids.set(decl, caller);
        if (name) {
          const matches = graph.nodes.get(key) ?? [];
          const signature = source.text.slice(start, node.body.pos).trimEnd();
          // A literal anchor must cover this declaration's full name, even when the
          // same text appears in a parameter default or an inline comment.
          const token = ts.getNameOfDeclaration(decl);
          const nameStart = token ? token.getStart(source) - start : -1;
          const nameEnd = token ? token.end - start : -1;
          matches.push({ id: caller, line, signature, nameStart, nameEnd });
          graph.nodes.set(key, matches);
        }
      }
      if (caller && (ts.isCallExpression(node) || ts.isNewExpression(node))) {
        const list = calls.get(caller) ?? [];
        list.push(node);
        calls.set(caller, list);
      }
      ts.forEachChild(node, (child) => visit(child, caller));
    };
    visit(source);
  }

  // Resolve the value declaration, since a parameter typed `typeof f` need not be f.
  function callee(call: ts.CallExpression | ts.NewExpression): string | undefined {
    if (ts.isNewExpression(call) || call.expression.kind === ts.SyntaxKind.SuperKeyword) {
      const decl = checker.getResolvedSignature(call)?.declaration;
      return decl && ids.get(decl);
    }
    let expr: ts.Expression = call.expression;
    const seen = new Set<ts.Node>();
    while (!seen.has(expr)) {
      seen.add(expr);
      if (wrapper(expr)) {
        expr = expr.expression;
        continue;
      }
      if (ids.has(expr)) return ids.get(expr);
      let location: ts.Node = expr;
      if (ts.isPropertyAccessExpression(expr)) location = expr.name;
      if (ts.isElementAccessExpression(expr)) {
        const key = expr.argumentExpression;
        if (!ts.isStringLiteralLike(key) && !ts.isNumericLiteral(key)) return;
        location = key;
      }
      let symbol = checker.getSymbolAtLocation(location);
      const property = symbol?.valueDeclaration;
      if (property && ts.isShorthandPropertyAssignment(property))
        symbol = checker.getShorthandAssignmentValueSymbol(property);
      if (!symbol) return;
      if (symbol.declarations?.some(ts.isTypeOnlyImportOrExportDeclaration)) return;
      if (symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
      const targets = symbol.declarations?.filter((decl) => ids.has(decl)) ?? [];
      if (targets.length === 1) return ids.get(targets[0]!);
      const decl = symbol.valueDeclaration;
      if (decl && ts.isPropertyAssignment(decl)) {
        expr = decl.initializer;
        continue;
      }
      if (
        !decl ||
        !ts.isVariableDeclaration(decl) ||
        !decl.initializer ||
        !(ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const)
      )
        return;
      expr = decl.initializer;
    }
  }

  for (const [from, sites] of calls) {
    const targets = new Set(sites.map(callee));
    for (const to of targets) if (to) graph.edges.push({ from, to });
  }
  return graph;
}
