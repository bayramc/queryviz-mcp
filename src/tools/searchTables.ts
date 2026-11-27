import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { siteUrl } from "../config.js";
import type { SearchResponse } from "../types.js";
import { READ_ONLY_ANNOTATIONS, errorResult, fail, ok, type ToolDeps } from "./shared.js";

export const NAME = "search_sap_tables";

export const inputSchema = {
  query: z
    .string()
    .min(1)
    .max(200)
    .describe('Business concept, table name, or description, e.g. "purchase order", "vendor master", "EKKO".'),
  module: z
    .string()
    .max(10)
    .optional()
    .describe("Optional SAP module filter: FI, CO, MM, SD, PP, or HR."),
  limit: z.number().int().min(1).max(50).optional().describe("Max results, 1-50. Default 10."),
};

export interface SearchArgs {
  query: string;
  module?: string;
  limit?: number;
}

export async function searchTables(args: SearchArgs, deps: ToolDeps, signal?: AbortSignal): Promise<CallToolResult> {
  const query = args.query.trim();
  if (!query) return fail("query is required — pass a business term or SAP table name.");
  const module = args.module?.trim().toUpperCase() || undefined;

  try {
    const res = await deps.client.get<SearchResponse>(
      "/search",
      { q: query, module, limit: args.limit ?? 10 },
      signal,
    );
    const results = res.results.map((r) => ({
      table_name: r.table_name,
      description: r.description,
      module_code: r.module_code,
      category: r.category,
      queryviz_url: siteUrl.table(r.table_name),
    }));
    const cds_results = res.cds_results.map((c) => ({
      view_name: c.view_name,
      description: c.description,
      view_type: c.view_type,
      module_code: c.module_code,
    }));

    const payload: Record<string, unknown> = {
      query: res.query,
      module: module ?? null,
      total: res.total,
      results,
      cds_results,
    };
    if (results.length === 0 && cds_results.length === 0) {
      payload.hint = module
        ? `No matches in module ${module}. Retry without the module filter, or use a broader business term.`
        : 'No matches. Try a broader business term (e.g. "vendor", "sales order", "material stock") or an exact SAP table name.';
    } else {
      if (res.partial_match) {
        payload.match_note =
          "No table matched the whole phrase, so these match individual words, best first. Check the descriptions before relying on one.";
      }
      payload.next_step =
        "Call get_table_details for a table's fields and relationships, or get_join_path to join two tables.";
    }
    return ok(payload);
  } catch (err) {
    return errorResult(err);
  }
}

export function register(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    NAME,
    {
      title: "Search SAP tables",
      description:
        "Search the QueryViz catalog of SAP ECC/S/4HANA tables by business concept, table name, or description. " +
        "Use this first whenever the user asks about SAP data and you need to find the right table (e.g. \"where are purchase orders stored?\"). " +
        "Returns matching tables (name, description, module, category) plus matching S/4HANA CDS views.",
      inputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args, extra) => searchTables(args, deps, extra.signal),
  );
}
