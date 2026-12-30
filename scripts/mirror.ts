import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const npm = "https://registry.npmjs.org";
const github = "https://npm.pkg.github.com";
const cli = "@stanfish06/agentdoc";
const platforms = ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64"];
const exact = /^\d+\.\d+\.\d+$/;

type Manifest = {
  name: string;
  version: string;
  repository: { url: string };
  optionalDependencies?: Record<string, string>;
};
type Release = { dist: { tarball: string; integrity: string } };
type Packument = { versions: Record<string, Release>; "dist-tags": { latest: string } };

// The CLI can pin an older checker even when a same-version checker also exists.
export function nativePlan(pkg: Manifest, includeBuilds: boolean) {
  const deps = pkg.optionalDependencies ?? {};
  if (pkg.name !== cli || !exact.test(pkg.version) || Object.keys(deps).length !== platforms.length)
    throw Error("Unexpected AgentDoc release manifest");
  return platforms.flatMap((platform) => {
    const name = cli + "-" + platform;
    const pin = deps[name];
    if (!pin || !exact.test(pin)) throw Error("Expected an exact checker pin for " + name);
    const versions = includeBuilds && pin !== pkg.version ? [pin, pkg.version] : [pin];
    return versions.map((version) => ({ name, version }));
  });
}

async function metadata(registry: string, name: string): Promise<Packument | undefined> {
  const response = await fetch(registry + "/" + name.replace("/", "%2f"), {
    headers: registry === github ? { authorization: "Bearer " + process.env.NODE_AUTH_TOKEN } : {},
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 404) return undefined;
  if (!response.ok) throw Error(`${registry} lookup for ${name} returned HTTP ${response.status}`);
  return (await response.json()) as Packument;
}

export function verifyBytes(bytes: Buffer, expected: string, spec: string) {
  if ("sha512-" + createHash("sha512").update(bytes).digest("base64") !== expected)
    throw Error("Tarball integrity mismatch for " + spec);
}

// npm accepts uploads asynchronously. The metadata can appear before the tarball.
async function download(name: string, version: string, dir: string, deadline: number) {
  const spec = name + "@" + version;
  const path = join(dir, spec.slice(spec.indexOf("/") + 1) + ".tgz");
  for (;;) {
    const source = await metadata(npm, name);
    const release = source?.versions[version];
    if (source && release) {
      const { tarball, integrity } = release.dist;
      if (new URL(tarball).origin !== npm) throw Error("Unexpected npm tarball host for " + spec);
      const response = await fetch(tarball, {
        redirect: "error",
        signal: AbortSignal.timeout(90000),
      });
      if (response.ok) {
        const bytes = Buffer.from(await response.arrayBuffer());
        verifyBytes(bytes, integrity, spec);
        writeFileSync(path, bytes);
        const pkg: Manifest = JSON.parse(
          execFileSync("tar", ["-xOzf", path, "package/package.json"], { encoding: "utf8" }),
        );
        if (
          pkg.name !== name ||
          pkg.version !== version ||
          pkg.repository.url !== "git+https://github.com/stanfish06/AgentDoc.git"
        )
          throw Error("Unexpected tarball manifest for " + spec);
        const tag = source["dist-tags"].latest === version ? "latest" : "backfill";
        return { name, version, spec, path, pkg, integrity, tag };
      }
      if (response.status !== 404) throw Error(`${spec} download returned HTTP ${response.status}`);
    }
    if (Date.now() >= deadline) throw Error("npm has not served " + spec);
    console.log("Waiting for npm to serve", spec);
    await delay(20000);
  }
}

async function mirror(item: Awaited<ReturnType<typeof download>>, dir: string) {
  const { name, version, spec, path, integrity, tag } = item;
  const target = await metadata(github, name);
  if (!target?.versions[version]) {
    console.log("Publishing", spec, "to GitHub Packages");
    execFileSync("npm", ["publish", path, "--ignore-scripts", "--registry", github, "--tag", tag], {
      stdio: "inherit",
    });
    for (let attempt = 0; attempt < 12; attempt++) {
      if ((await metadata(github, name))?.versions[version]) break;
      await delay(5000);
    }
  }
  // Download from GitHub with npm's registry-scoped credentials and an isolated cache.
  const filename = execFileSync(
    "npm",
    [
      "pack",
      spec,
      "--loglevel=error",
      "--ignore-scripts",
      "--registry",
      github,
      "--cache",
      join(dir, "cache"),
      "--pack-destination",
      dir,
    ],
    { encoding: "utf8" },
  ).trim();
  verifyBytes(readFileSync(join(dir, filename)), integrity, spec);
  console.log("Verified GitHub download against npm", spec, integrity);
}

if (import.meta.main) {
  const version = process.env.RELEASE_TAG?.slice(1) ?? "";
  if (!exact.test(version) || !process.env.NODE_AUTH_TOKEN)
    throw Error("Missing release tag or workflow token");
  const dir = mkdtempSync(join(tmpdir(), "agentdoc-mirror-"));
  const deadline = Date.now() + 30 * 60 * 1000;
  const command = await download(cli, version, dir, deadline);
  for (const { name, version } of nativePlan(command.pkg, !process.env.REUSE_NATIVE)) {
    await mirror(await download(name, version, dir, deadline), dir);
  }
  await mirror(command, dir);
}
