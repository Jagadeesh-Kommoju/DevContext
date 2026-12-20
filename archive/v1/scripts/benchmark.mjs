import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { scanRepository } from "../dist/scanner/index.js";

const execFileAsync = promisify(execFile);
const CLI_ENTRY = path.resolve(process.cwd(), "dist/cli/index.js");

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

function stats(values) {
  return {
    samples: values.length,
    medianMs: Number(median(values).toFixed(2)),
    minMs: Number(Math.min(...values).toFixed(2)),
    maxMs: Number(Math.max(...values).toFixed(2)),
  };
}

async function generateSyntheticRepo(fileCount) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `devcontext-bench-${fileCount}-`));
  await fs.writeFile(
    path.join(dir, "package.json"),
    JSON.stringify({
      name: `bench-${fileCount}`,
      version: "1.0.0",
      type: "module",
      scripts: { build: "tsc", test: "vitest run" },
      devDependencies: { typescript: "^6.0.0", vitest: "^5.0.0" },
    }),
    "utf8",
  );
  await fs.writeFile(path.join(dir, "package-lock.json"), "{}", "utf8");
  await fs.writeFile(
    path.join(dir, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { strict: true } }),
    "utf8",
  );

  const dirsToCreate = 20;
  for (let d = 0; d < dirsToCreate; d += 1) {
    await fs.mkdir(path.join(dir, "src", `module-${d}`), { recursive: true });
  }

  const batchSize = 100;
  const remaining = Math.max(0, fileCount - 3);
  for (let i = 0; i < remaining; i += batchSize) {
    const writes = [];
    for (let j = i; j < Math.min(remaining, i + batchSize); j += 1) {
      const mod = j % dirsToCreate;
      const content = `export const value${j} = ${j};\nexport function fn${j}(x: number): number { return x + ${j}; }\n`;
      writes.push(
        fs.writeFile(path.join(dir, "src", `module-${mod}`, `file-${j}.ts`), content, "utf8"),
      );
    }
    await Promise.all(writes);
  }
  return dir;
}

async function measureCliStartup(runs = 5) {
  const times = [];
  for (let i = 0; i < runs; i += 1) {
    const t0 = performance.now();
    await execFileAsync(process.execPath, [CLI_ENTRY, "--version"]);
    times.push(performance.now() - t0);
  }
  return stats(times);
}

async function measureScan(fileCount, runs = 3) {
  const repo = await generateSyntheticRepo(fileCount);
  const fullTimes = [];
  const incTimes = [];
  let maxRssMb = 0;
  try {
    // Prime cache for incremental measurement after cold full scans
    for (let i = 0; i < runs; i += 1) {
      const t0 = performance.now();
      const cpuBefore = process.cpuUsage();
      await scanRepository(repo, { incremental: false, saveCache: i === runs - 1 });
      const cpuAfter = process.cpuUsage(cpuBefore);
      fullTimes.push(performance.now() - t0);
      const rssMb = process.memoryUsage().rss / (1024 * 1024);
      if (rssMb > maxRssMb) {
        maxRssMb = rssMb;
      }
      void cpuAfter;
    }

    for (let i = 0; i < runs; i += 1) {
      const t0 = performance.now();
      await scanRepository(repo, { incremental: true, saveCache: false });
      incTimes.push(performance.now() - t0);
      const rssMb = process.memoryUsage().rss / (1024 * 1024);
      if (rssMb > maxRssMb) {
        maxRssMb = rssMb;
      }
    }

    return {
      fileCount,
      fullScan: stats(fullTimes),
      incrementalScan: stats(incTimes),
      peakRssMb: Number(maxRssMb.toFixed(1)),
    };
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
}

async function main() {
  const envInfo = {
    recordedAt: new Date().toISOString(),
    node: process.version,
    platform: `${process.platform} ${os.release()} (${os.arch()})`,
    cpus: `${os.cpus().length}x ${os.cpus()[0]?.model ?? "unknown"}`,
    totalMemGb: Number((os.totalmem() / 1024 ** 3).toFixed(1)),
  };

  console.log("Running DevContext benchmarks...");
  const cliColdStart = await measureCliStartup(5);
  const scan1k = await measureScan(1000, 3);
  const scan10k = await measureScan(10000, 3);

  const report = {
    environment: envInfo,
    cliVersionStartup: cliColdStart,
    scan1000Files: scan1k,
    scan10000Files: scan10k,
  };

  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
