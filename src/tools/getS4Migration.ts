import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { QueryVizApiError } from "../client.js";
import { siteUrl } from "../config.js";
import { normalizeTableName } from "../sap.js";
import type { S4MappingDetail } from "../types.js";
import { READ_ONLY_ANNOTATIONS, checkTableName, errorResult, fail, ok, type ToolDeps } from "./shared.js";

export const NAME = "get_s4_migration";

export const inputSchema = {
  table_name: z.string().min(1).max(40).describe('ECC table name, e.g. "BSEG", "MSEG", "KNA1".'),
};

export async function getS4Migration(
  args: { table_name: string },
  deps: ToolDeps,
  signal?: AbortSignal,
): Promise<CallToolResult> {
  const name = normalizeTableName(args.table_name);
  const invalid = checkTableName(name);
  if (invalid) return fail(invalid);

  try {
    const m = await deps.client.get<S4MappingDetail>(`/tables/${name}/s4-mapping`, undefined, signal);
    const { id: _id, ...rest } = m;
    return ok({ mapping_found: true, ...rest, queryviz_url: siteUrl.s4Migration() });
  } catch (err) {
    // An unmapped table is an answer, not a failure.
    if (err instanceof QueryVizApiError && err.status === 404) {
      return ok({
        mapping_found: false,
        ecc_table: name,
        message: `No S/4HANA migration mapping for ${name} in QueryViz. The table may be unchanged in S/4HANA, may already be an S/4 table (e.g. ACDOCA, MATDOC), or isn't covered yet — don't assume either way. Browse covered mappings at ${siteUrl.s4Migration()}.`,
      });
    }
    return errorResult(err);
  }
}

export function register(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    NAME,
    {
      title: "Get S/4HANA migration status",
      description:
        "Get the S/4HANA migration status of an ECC table: unchanged, replaced, merged, or deprecated; the S/4HANA replacement " +
        "(e.g. BSEG → ACDOCA, MSEG → MATDOC, KNA1/LFA1 → Business Partner BUT000), key structural differences, and migration notes. " +
        "Use when the user is moving reports or extracts from ECC to S/4HANA, or asks whether a table still exists in S/4.",
      inputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args, extra) => getS4Migration(args, deps, extra.signal),
  );
}
