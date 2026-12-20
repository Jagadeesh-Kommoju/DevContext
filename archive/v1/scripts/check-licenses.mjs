import * as fs from "node:fs/promises";
import * as path from "node:path";

async function readPkg(dir) {
  const raw = await fs.readFile(path.join(dir, "package.json"), "utf8");
  return JSON.parse(raw);
}

async function main() {
  const root = process.cwd();
  const rootPkg = await readPkg(root);
  const runtimeDeps = Object.keys(rootPkg.dependencies ?? {});
  const devDeps = Object.keys(rootPkg.devDependencies ?? {});

  const rows = [];
  for (const [scope, names] of [
    ["runtime", runtimeDeps],
    ["dev", devDeps],
  ]) {
    for (const name of names.sort()) {
      try {
        const pkg = await readPkg(path.join(root, "node_modules", name));
        rows.push({
          scope,
          name,
          version: pkg.version ?? "unknown",
          license: pkg.license ?? "unknown",
        });
      } catch {
        rows.push({ scope, name, version: "missing", license: "unknown" });
      }
    }
  }

  console.log("Direct dependency license inventory:\n");
  for (const row of rows) {
    console.log(`- [${row.scope}] ${row.name}@${row.version} — ${row.license}`);
  }

  const disallowed = rows.filter(
    (r) =>
      r.scope === "runtime" &&
      !["MIT", "ISC", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "0BSD"].includes(r.license),
  );
  if (disallowed.length > 0) {
    console.error("\nDisallowed or unverified runtime license(s):", disallowed);
    process.exitCode = 1;
  } else {
    console.log("\n[PASS] All direct runtime dependencies use permissive OSI-approved licenses.");
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
