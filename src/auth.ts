import { mkdir, readFile, writeFile, chmod } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export type ApiKeySource = "flag" | "env" | "config" | "none";

export interface ResolvedApiKey {
  apiKey?: string;
  source: ApiKeySource;
}

export interface QueryVizConfig {
  apiKey?: string;
  [key: string]: unknown;
}

export function configDir(home: string = homedir()): string {
  return join(home, ".queryviz");
}

export function configPath(home?: string): string {
  return join(configDir(home), "config.json");
}

export async function readConfig(home?: string): Promise<QueryVizConfig> {
  try {
    const parsed: unknown = JSON.parse(await readFile(configPath(home), "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as QueryVizConfig) : {};
  } catch {
    return {}; // missing or unreadable config is the normal anonymous case
  }
}

/** Merge into ~/.queryviz/config.json, readable by the owner only. */
export async function writeConfig(update: QueryVizConfig, home?: string): Promise<string> {
  const dir = configDir(home);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const merged = { ...(await readConfig(home)), ...update };
  const path = configPath(home);
  await writeFile(path, JSON.stringify(merged, null, 2) + "\n", { mode: 0o600 });
  await chmod(path, 0o600).catch(() => {}); // tighten a pre-existing file too
  return path;
}

/**
 * API key resolution order:
 *   1. --api-key flag (explicit wins)
 *   2. QUERYVIZ_API_KEY environment variable
 *   3. ~/.queryviz/config.json → { "apiKey": "qv_..." }
 *   4. none — anonymous usage still works, with lower rate limits
 */
export async function resolveApiKey(opts: {
  flag?: string;
  env?: NodeJS.ProcessEnv;
  home?: string;
} = {}): Promise<ResolvedApiKey> {
  const flag = opts.flag?.trim();
  if (flag) return { apiKey: flag, source: "flag" };

  const env = (opts.env ?? process.env).QUERYVIZ_API_KEY?.trim();
  if (env) return { apiKey: env, source: "env" };

  const fromFile = (await readConfig(opts.home)).apiKey;
  if (typeof fromFile === "string" && fromFile.trim()) {
    return { apiKey: fromFile.trim(), source: "config" };
  }
  return { source: "none" };
}
