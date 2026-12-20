import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

export async function createTempRepo(
  files: Record<string, string | Buffer> = {},
  prefix = "devcontext-test-",
): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  await writeFiles(dir, files);
  return dir;
}

export async function writeFiles(
  root: string,
  files: Record<string, string | Buffer>,
): Promise<void> {
  for (const [relPath, content] of Object.entries(files)) {
    const full = path.join(root, relPath);
    await fs.mkdir(path.dirname(full), { recursive: true });
    if (typeof content === "string") {
      await fs.writeFile(full, content, "utf8");
    } else {
      await fs.writeFile(full, content);
    }
  }
}

export async function removeDir(dir: string): Promise<void> {
  await fs.rm(dir, { recursive: true, force: true });
}

export async function readText(root: string, relPath: string): Promise<string> {
  return fs.readFile(path.join(root, relPath), "utf8");
}

export async function pathExists(fullPath: string): Promise<boolean> {
  try {
    await fs.access(fullPath);
    return true;
  } catch {
    return false;
  }
}
