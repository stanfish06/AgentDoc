import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { nativePlan, verifyBytes } from "../scripts/mirror.ts";

const name = "@stanfish06/agentdoc";
const names = ["linux-x64", "linux-arm64", "darwin-arm64", "darwin-x64"].map((p) => name + "-" + p);
function release(version: string, pin: string) {
  return {
    name,
    version,
    repository: { url: "git+https://github.com/stanfish06/AgentDoc.git" },
    optionalDependencies: Object.fromEntries(names.map((n) => [n, pin])),
  };
}

test("a matching release mirrors each checker once", () => {
  const packages = nativePlan(release("1.2.0", "1.2.0"), true);
  expect(packages).toHaveLength(names.length);
  for (const name of names) expect(packages).toContainEqual({ name, version: "1.2.0" });
});

test("backfill includes the exact native pins before newer builds and respects CLI-only releases", () => {
  const pkg = release("1.3.0", "1.2.0");
  for (const includeBuilds of [false, true]) {
    const plan = nativePlan(pkg, includeBuilds);
    for (const name of names) {
      const versions = plan.filter((p) => p.name === name).map((p) => p.version);
      expect(versions).toEqual(includeBuilds ? ["1.2.0", "1.3.0"] : ["1.2.0"]);
    }
  }
});

test("a malformed or unrelated dependency cannot enter the GitHub publish list", () => {
  expect(() => nativePlan(release("1.2.0", "^1.0.0"), true)).toThrow("exact checker pin");
  const pkg = release("1.2.0", "1.0.0");
  delete pkg.optionalDependencies[names[0]!];
  expect(() => nativePlan(pkg, false)).toThrow();
  pkg.optionalDependencies["other-package"] = "1.0.0";
  expect(() => nativePlan(pkg, false)).toThrow();
});

test("mirror rejects a registry download with changed bytes", () => {
  const data = Buffer.from("original");
  const digest = "sha512-" + createHash("sha512").update(data).digest("base64");
  verifyBytes(data, digest, name);
  expect(() => verifyBytes(Buffer.from("different"), digest, name)).toThrow("integrity mismatch");
});
