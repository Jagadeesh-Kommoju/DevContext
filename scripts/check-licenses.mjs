import * as fs from "node:fs/promises";
import * as path from "node:path";

async function readPkg(dir) {
  return JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8"));
}

async function main() {
  const root = process.cwd();
  const rootPkg = await readPkg(root);
  const rows = [];
  for (const [scope, names] of [
    ["runtime", Object.keys(rootPkg.dependencies ?? {})],
    ["dev", Object.keys(rootPkg.devDependencies ?? {})],
  ]) {
    for (const name of names.sort()) {
      const pkg = await readPkg(path.join(root, "node_modules", name));
      rows.push({
        scope,
        name,
        version: pkg.version ?? "unknown",
        license: pkg.license ?? "unknown",
      });
    }
  }
  for (const r of rows) {
    console.log(`- [${r.scope}] ${r.name}@${r.version} — ${r.license}`);
  }
  const disallowed = rows.filter(
    (r) =>
      r.scope === "runtime" &&
      !["MIT", "ISC", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "0BSD"].includes(r.license),
  );
  if (disallowed.length > 0) {
    console.error("Disallowed runtime license(s):", disallowed);
    process.exitCode = 1;
  } else {
    console.log("[PASS] All direct runtime dependencies use permissive OSI-approved licenses.");
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
