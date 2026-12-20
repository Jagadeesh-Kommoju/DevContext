import { afterEach, describe, expect, it } from "vitest";
import {
  createDefaultConfig,
  loadConfig,
  parseConfigContent,
  saveConfig,
} from "../../src/config/index.js";
import { DevContextError } from "../../src/utils/index.js";
import { createTempRepo, removeDir } from "../helpers.js";

const tempDirs: string[] = [];
async function makeRepo(files: Record<string, string> = {}): Promise<string> {
  const dir = await createTempRepo(files);
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await removeDir(dir);
    }
  }
});

describe("config/loader", () => {
  it("returns defaults when config file is missing", async () => {
    const repo = await makeRepo();
    const loaded = await loadConfig(repo);
    expect(loaded.exists).toBe(false);
    expect(loaded.config.adapters.enabled).toEqual(["agents-md", "claude-code", "antigravity"]);
  });

  it("saves and reloads valid YAML config deterministically", async () => {
    const repo = await makeRepo();
    const cfg = createDefaultConfig({ projectName: "demo-app", adapters: ["agents-md", "cursor"] });
    await saveConfig(repo, cfg);
    const loaded = await loadConfig(repo);
    expect(loaded.exists).toBe(true);
    expect(loaded.config.project.name).toBe("demo-app");
    expect(loaded.config.adapters.enabled).toEqual(["agents-md", "cursor"]);
  });

  it("rejects malformed YAML, empty config, wrong schemaVersion, and invalid JSON config", () => {
    expect(() => parseConfigContent("", "config.yaml")).toThrow(DevContextError);
    expect(() => parseConfigContent("schemaVersion: 99\n", "config.yaml")).toThrow(DevContextError);
    expect(() => parseConfigContent("adapters: [unclosed", "config.yaml")).toThrow(DevContextError);
    expect(() => parseConfigContent("{invalid", "config.json")).toThrow(DevContextError);
    expect(() => parseConfigContent("- item1\n- item2\n", "config.yaml")).toThrow(DevContextError);
  });

  it("rejects path traversal in configured memory/backup directories", async () => {
    const repo = await makeRepo({
      ".devcontext/config.yaml": "schemaVersion: 1\nmemory:\n  decisionsDir: ../escape\n",
    });
    await expect(loadConfig(repo)).rejects.toThrow(DevContextError);
  });

  it("rejects duplicate keys and unknown adapter IDs", () => {
    expect(() =>
      parseConfigContent("schemaVersion: 1\nadapters:\n  enabled: [unknown-tool]\n", "config.yaml"),
    ).toThrow(DevContextError);
    expect(() => parseConfigContent("schemaVersion: 1\nschemaVersion: 1\n", "config.yaml")).toThrow(
      DevContextError,
    );
  });
});
