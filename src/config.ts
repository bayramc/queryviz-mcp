/** Package version. Kept in sync with package.json (asserted by a test). */
export const VERSION = "1.0.1";

/**
 * Production API (Railway custom domain). Override with QUERYVIZ_API_URL,
 * e.g. http://localhost:8000/api for local development.
 */
export const DEFAULT_API_BASE = "https://api.queryviz.io/api";

/** Public website, used for deep links in tool output. */
export const SITE_URL = "https://queryviz.io";

export const REQUEST_TIMEOUT_MS = 15_000;
export const RETRY_DELAY_MS = 2_000;

export function resolveApiBase(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.QUERYVIZ_API_URL?.trim();
  return (raw || DEFAULT_API_BASE).replace(/\/+$/, "");
}

/** How to unlock account-gated templates in the MCP server. */
export const UNLOCK_STEPS =
  "Create a free QueryViz account (14-day full-access trial, no card), create an API key at https://queryviz.io/account, " +
  "then run `npx queryviz-mcp setup` (or set QUERYVIZ_API_KEY in the MCP config) and restart the MCP server.";

export const siteUrl = {
  table: (name: string) => `${SITE_URL}/tables/${encodeURIComponent(name)}`,
  template: (slug: string) => `${SITE_URL}/templates/${encodeURIComponent(slug)}`,
  templates: () => `${SITE_URL}/templates`,
  s4Migration: () => `${SITE_URL}/s4-migration`,
  mcp: () => `${SITE_URL}/mcp`,
  account: () => `${SITE_URL}/account`,
  pricing: () => `${SITE_URL}/pricing`,
};
