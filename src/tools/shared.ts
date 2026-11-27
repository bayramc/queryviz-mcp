import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { QueryVizApiError } from "../client.js";
import { SITE_URL, siteUrl } from "../config.js";

/** JSON payload as tool text output — models read it well and new backend fields pass straight through. */
export function ok(payload: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
}

/** A tool-level error the model can read and recover from (not a protocol error). */
export function fail(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

export interface ErrorContext {
  /** Message for a 404, specific to what the tool was looking up. */
  notFound?: string;
}

/** Map any thrown error to a helpful, actionable tool result. */
export function errorResult(err: unknown, ctx: ErrorContext = {}): CallToolResult {
  if (!(err instanceof QueryVizApiError)) {
    const msg = err instanceof Error ? err.message : String(err);
    return fail(`Unexpected error talking to QueryViz: ${msg}`);
  }
  if (err.kind !== "http") return fail(err.message);

  switch (err.status) {
    case 404:
      return fail(ctx.notFound ?? err.detail ?? "Not found.");
    case 401:
      // Phase 1b: the backend answers 401 for an invalid/revoked X-API-Key.
      if (err.detail && /api key/i.test(err.detail)) {
        return fail(`Invalid or revoked API key. Generate a new one at ${siteUrl.account()} (or remove QUERYVIZ_API_KEY to continue anonymously).`);
      }
      return fail(err.detail ?? "Authentication required.");
    case 429: {
      const wait = err.retryAfter ? ` Try again in ${err.retryAfter}s.` : " Try again in a minute.";
      return fail(`Rate limit reached.${wait} An API key raises the limit — see ${siteUrl.mcp()}.`);
    }
    case 400:
    case 422:
      return fail(err.detail ?? `Invalid request (HTTP ${err.status}).`);
    default:
      if (err.status && err.status >= 500) {
        return fail(`The QueryViz API is temporarily unavailable (HTTP ${err.status}). Try again in a moment, or use ${SITE_URL} directly.`);
      }
      return fail(err.message);
  }
}

export const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

export interface ToolDeps {
  client: import("../client.js").QueryVizClient;
}

/** Validate a table-name argument the same way the backend does, with a friendly message. */
export function checkTableName(name: string, argName = "table_name"): string | undefined {
  if (!name) return `${argName} is required.`;
  if (!/^[A-Z0-9_]{1,30}$/.test(name)) {
    return `'${name}' isn't a valid table name for the QueryViz catalog (standard SAP tables only: letters, digits and underscores, max 30 characters — namespaced /XYZ/ tables aren't covered). Use search_sap_tables to find the right table.`;
  }
  return undefined;
}
