import { expect, test } from "bun:test";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { checkReport } from "../src/check.ts";
import { docMap } from "../src/map.ts";
import { openRepo } from "../src/repo.ts";
import { addModel } from "../src/scaffold.ts";
import { javaAvailable } from "../src/tlc.ts";
import { FIXTURE, copyTree, replaceIn } from "./helpers.ts";

const arch = "docs/architecture.md";
const handler = 'handled Queued at backend/src/main/java/App.java "class App"';
function model() {
  const root = copyTree(FIXTURE);
  addModel(root, "Order");
  replaceIn(root, arch, "pending Queued", handler);
  replaceIn(root, arch, "pending Running", 'skipped Running "The worker owns execution"');
  replaceIn(root, arch, "pending Done", 'skipped Done "Terminal state"');
  return root;
}

test("model names cannot escape the folder and reruns preserve partial pairs", () => {
  const root = copyTree(FIXTURE);
  expect(() => addModel(root, "../Oops")).toThrow();
  const dir = join(root, "docs/models");
  mkdirSync(dir);
  writeFileSync(join(dir, "Keep.tla"), "custom");
  expect(addModel(root, "Keep").written).toEqual([]);
  expect(readFileSync(join(dir, "Keep.tla"), "utf8")).toBe("custom");
  expect(existsSync(join(dir, "Keep.cfg"))).toBe(false);
  addModel(root, "New");
  expect(addModel(root, "New").written).toEqual([]);
  expect(readFileSync(join(root, arch), "utf8").match(/model New/g)).toHaveLength(1);
});

test("flow references are checked even without Java and map names the predicate owner", () => {
  const root = model();
  const map = docMap(openRepo(root));
  expect(map.items.find((i) => i.owner === "Order.Queued")?.targets[0]?.path).toBe(
    "backend/src/main/java/App.java",
  );
  const report = checkReport(openRepo(root), false);
  expect(report.models[0]?.status).toBe("unchecked");
  expect(report.findings.map((f) => f.rule)).toEqual(["tlc-unchecked"]);
  replaceIn(root, arch, "class App", "stale handler");
  replaceIn(root, arch, '"Terminal state"', '"  "');
  appendFileSync(join(root, arch), "\n```flow\nmodel Missing\nhandled Oops at absent.ts\n```\n");
  const invalid = checkReport(openRepo(root), false);
  expect(invalid.findings.filter((f) => f.rule === "flow-doc")).toHaveLength(3);
  expect(invalid.findings.some((f) => f.rule === "flow-model")).toBe(true);
});

const real = test.skipIf(!javaAvailable());

real(
  "TLC checks the model, finds an uncovered intermediate state, and leaves no artifacts",
  () => {
    const root = model();
    writeFileSync(join(root, "docs/models/Support.tla"), "---- MODULE Support ----\n====\n");
    const report = checkReport(openRepo(root));
    expect(report.findings).toEqual([]);
    expect(report.models).toEqual([{ file: "docs/models/Order.tla", status: "passed", states: 3 }]);
    replaceIn(root, arch, /skipped Running .+/, "");
    const gap = checkReport(openRepo(root));
    expect(gap.findings[0]?.rule).toBe("flow-uncovered");
    expect(gap.findings[0]?.message).toContain('phase = "running"');
    expect(readdirSync(join(root, "docs/models")).sort()).toEqual([
      "Order.cfg",
      "Order.tla",
      "Support.tla",
    ]);
  },
  30000,
);

real(
  "a bad predicate or broken original invariant cannot become a pass",
  () => {
    const root = model();
    replaceIn(root, arch, "handled Queued", "handled Typo");
    const bad = checkReport(openRepo(root));
    expect(bad.findings[0]?.rule).toBe("flow-predicate");
    expect(bad.findings[0]?.message).toContain("Typo");
    replaceIn(root, "docs/models/Order.cfg", "INVARIANT ValidPhase", "INVARIANT Queued");
    const violation = checkReport(openRepo(root));
    expect(violation.findings[0]?.rule).toBe("tlc");
    expect(violation.findings[0]?.message).toContain("Invariant Queued is violated");
  },
  30000,
);
