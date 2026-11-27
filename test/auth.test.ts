import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { configPath, resolveApiKey, writeConfig } from "../src/auth.js";

describe("API key resolution", () => {
  it("prefers flag, then env, then config file, then none", async () => {
    const home = await mkdtemp(join(tmpdir(), "qv-"));
    expect(await resolveApiKey({ env: {}, home })).toEqual({ source: "none" });

    await writeConfig({ apiKey: "qv_file" }, home);
    expect(await resolveApiKey({ env: {}, home })).toEqual({ apiKey: "qv_file", source: "config" });
    expect(await resolveApiKey({ env: { QUERYVIZ_API_KEY: " qv_env " }, home })).toEqual({ apiKey: "qv_env", source: "env" });
    expect(await resolveApiKey({ flag: "qv_flag", env: { QUERYVIZ_API_KEY: "qv_env" }, home })).toEqual({ apiKey: "qv_flag", source: "flag" });
  });

  it("writes the config owner-readable only and merges existing keys", async () => {
    const home = await mkdtemp(join(tmpdir(), "qv-"));
    await writeConfig({ other: 1 }, home);
    await writeConfig({ apiKey: "qv_x" }, home);
    expect((await stat(configPath(home))).mode & 0o777).toBe(0o600);
    expect(await resolveApiKey({ env: {}, home })).toMatchObject({ apiKey: "qv_x" });
  });

  it("ignores a malformed config file", async () => {
    const home = await mkdtemp(join(tmpdir(), "qv-"));
    const { mkdir, writeFile } = await import("node:fs/promises");
    await mkdir(join(home, ".queryviz"));
    await writeFile(configPath(home), "{not json");
    expect(await resolveApiKey({ env: {}, home })).toEqual({ source: "none" });
  });
});
