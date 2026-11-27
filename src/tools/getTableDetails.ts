import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { siteUrl } from "../config.js";
import { isClientDependent, normalizeTableName, orientJoin, otherTable, relationshipRank } from "../sap.js";
import type { RelationshipResponse, TableDetail, TemplateSummary } from "../types.js";
import { READ_ONLY_ANNOTATIONS, checkTableName, errorResult, fail, ok, type ToolDeps } from "./shared.js";

export const NAME = "get_table_details";

export const inputSchema = {
  table_name: z.string().min(1).max(40).describe('Exact SAP table name, e.g. "EKKO". Case-insensitive.'),
};

/**
 * One entry per neighbouring table + join fields. The catalog often stores
 * both directions (EKKO→EKPO and EKPO→EKKO); keep the outgoing one.
 */
export function summarizeRelationships(table: string, rels: RelationshipResponse[]) {
  const sorted = [...rels].sort((a, b) => {
    const outA = a.source_table_name === table ? 0 : 1;
    const outB = b.source_table_name === table ? 0 : 1;
    return outA - outB || relationshipRank(a) - relationshipRank(b);
  });
  const seen = new Set<string>();
  const out = [];
  for (const rel of sorted) {
    const related = otherTable(rel, table);
    if (related === table) continue;
    const step = orientJoin(rel, table, related);
    const key = `${related}|${step.join_fields}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      related_table: related,
      direction: rel.source_table_name === table ? "outgoing" : "incoming",
      relationship_type: rel.relationship_type,
      cardinality: step.cardinality,
      join_fields: step.join_fields,
      join_type: step.join_type,
      join_condition: step.join_condition,
    });
  }
  return out.sort((a, b) => a.related_table.localeCompare(b.related_table));
}

export async function getTableDetails(
  args: { table_name: string },
  deps: ToolDeps,
  signal?: AbortSignal,
): Promise<CallToolResult> {
  const name = normalizeTableName(args.table_name);
  const invalid = checkTableName(name);
  if (invalid) return fail(invalid);

  try {
    const [table, templates] = await Promise.all([
      deps.client.get<TableDetail>(`/tables/${name}`, undefined, signal),
      deps.client.listTemplates(signal).catch((): TemplateSummary[] => []),
    ]);

    const { fields, relationships, id: _id, module_color: _c, ...rest } = table;
    return ok({
      ...rest,
      client_dependent: isClientDependent(table.table_name),
      fields: fields.map((f) => ({
        field_name: f.field_name,
        description: f.description,
        data_type: f.data_type,
        length: f.length,
        is_key: f.is_key,
      })),
      fields_note:
        "Curated list of the fields consultants actually use, not the full DDIC definition." +
        (isClientDependent(table.table_name) ? " The table is client-dependent: MANDT is the first key field even if not listed." : ""),
      relationships: summarizeRelationships(table.table_name, relationships),
      related_templates: templates
        .filter((t) => t.tables_used.includes(table.table_name))
        .map((t) => ({ slug: t.slug, title: t.title, is_free: t.is_free })),
      queryviz_url: siteUrl.table(table.table_name),
    });
  } catch (err) {
    return errorResult(err, {
      notFound: `Table '${name}' isn't in the QueryViz catalog. Use search_sap_tables to find the correct table name.`,
    });
  }
}

export function register(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    NAME,
    {
      title: "Get SAP table details",
      description:
        "Get the structure of one SAP table: key and commonly used fields (with types and descriptions), every relationship to other tables " +
        "with ready-to-use join conditions (MANDT included), cardinality, module, and the query templates that use it. " +
        "Use after search_sap_tables, or directly when the user names a table (e.g. \"what's in EKKO?\").",
      inputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args, extra) => getTableDetails(args, deps, extra.signal),
  );
}
