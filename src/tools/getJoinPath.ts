import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { QueryVizApiError } from "../client.js";
import {
  joinNotes,
  mandtNote,
  normalizeTableName,
  orientJoin,
  otherTable,
  relationshipRank,
  type JoinStep,
} from "../sap.js";
import type { RelationshipResponse } from "../types.js";
import { READ_ONLY_ANNOTATIONS, checkTableName, errorResult, fail, ok, type ToolDeps } from "./shared.js";

export const NAME = "get_join_path";

export const inputSchema = {
  source_table: z.string().min(1).max(40).describe('First (driving) table, e.g. "EKKO".'),
  target_table: z.string().min(1).max(40).describe('Table to join to, e.g. "EKBE".'),
};

function between(rels: RelationshipResponse[], a: string, b: string): RelationshipResponse[] {
  return rels
    .filter(
      (r) =>
        (r.source_table_name === a && r.target_table_name === b) ||
        (r.source_table_name === b && r.target_table_name === a),
    )
    .sort((x, y) => {
      // Prefer the relationship stored in the a→b direction, then the strongest type.
      const dx = x.source_table_name === a ? 0 : 1;
      const dy = y.source_table_name === a ? 0 : 1;
      return relationshipRank(x) - relationshipRank(y) || dx - dy;
    });
}

function sqlSnippet(steps: JoinStep[]): string {
  const lines = [`FROM ${steps[0]!.from}`];
  for (const s of steps) lines.push(`${s.join_type} ${s.to} ON ${s.join_condition}`);
  return lines.join("\n");
}

const LOOKUP_TYPES = new Set(["master_lookup", "config", "text"]);

/** True when `rel` is a lookup from some table INTO `table` (i.e. `table` is the master/config side). */
function isLookupInto(rel: RelationshipResponse, table: string): boolean {
  return LOOKUP_TYPES.has(rel.relationship_type) && rel.target_table_name === table;
}

export interface JoinPathResult {
  path: { steps: JoinStep[]; alternatives: string[] } | null;
  /**
   * Master/config tables both sides merely reference (e.g. EKKO and BSEG both
   * point at LFA1). Joining through them is a many-to-many fan-out, not a
   * document link, so they are never offered as a path.
   */
  sharedLookups: string[];
}

/** Direct relationship first; otherwise the best one-hop path through a shared neighbour. */
export function findJoinPath(
  source: string,
  target: string,
  sourceRels: RelationshipResponse[],
  targetRels: RelationshipResponse[],
): JoinPathResult {
  const direct = between([...sourceRels, ...targetRels], source, target);
  if (direct.length > 0) {
    return { path: { steps: [orientJoin(direct[0]!, source, target)], alternatives: [] }, sharedLookups: [] };
  }

  const fromSource = new Map<string, RelationshipResponse[]>();
  for (const r of sourceRels) {
    const n = otherTable(r, source);
    if (n === source || n === target) continue;
    fromSource.set(n, [...(fromSource.get(n) ?? []), r]);
  }

  const candidates: { via: string; first: RelationshipResponse; second: RelationshipResponse; score: number }[] = [];
  const sharedLookups = new Set<string>();
  for (const via of fromSource.keys()) {
    const first = between(fromSource.get(via)!, source, via)[0];
    const second = between(targetRels, via, target)[0];
    if (!first || !second) continue;
    const viaIsSharedMaster =
      between(fromSource.get(via)!, source, via).every((r) => isLookupInto(r, via)) &&
      between(targetRels, via, target).every((r) => isLookupInto(r, via));
    if (viaIsSharedMaster) {
      sharedLookups.add(via);
      continue;
    }
    candidates.push({ via, first, second, score: relationshipRank(first) + relationshipRank(second) });
  }
  const shared = [...sharedLookups].sort();
  if (candidates.length === 0) return { path: null, sharedLookups: shared };

  candidates.sort((a, b) => a.score - b.score || a.via.localeCompare(b.via));
  const best = candidates[0]!;
  return {
    path: {
      steps: [orientJoin(best.first, source, best.via), orientJoin(best.second, best.via, target)],
      alternatives: candidates.slice(1, 4).map((c) => c.via),
    },
    sharedLookups: shared,
  };
}

export async function getJoinPath(
  args: { source_table: string; target_table: string },
  deps: ToolDeps,
  signal?: AbortSignal,
): Promise<CallToolResult> {
  const source = normalizeTableName(args.source_table);
  const target = normalizeTableName(args.target_table);
  const invalid = checkTableName(source, "source_table") ?? checkTableName(target, "target_table");
  if (invalid) return fail(invalid);
  if (source === target) return fail("source_table and target_table are the same table — pass two different tables.");

  const fetchRels = (t: string) =>
    deps.client.get<RelationshipResponse[]>(`/tables/${t}/relationships`, undefined, signal).catch((err: unknown) => {
      if (err instanceof QueryVizApiError && err.status === 404) {
        throw Object.assign(err, { missingTable: t });
      }
      throw err;
    });

  try {
    const [sourceRels, targetRels] = await Promise.all([fetchRels(source), fetchRels(target)]);
    const { path, sharedLookups } = findJoinPath(source, target, sourceRels, targetRels);

    if (!path) {
      return ok({
        path_found: false,
        source_table: source,
        target_table: target,
        message: `No direct or one-hop document link between ${source} and ${target} in the QueryViz catalog. The tables are probably connected through a longer chain: call get_table_details on each to see their neighbours, then chain get_join_path calls hop by hop.`,
        ...(sharedLookups.length > 0 && {
          shared_master_data: sharedLookups,
          shared_master_data_warning: `Both tables reference ${sharedLookups.join(", ")}, but that is shared master/config data, not a link between the documents — joining through it multiplies rows (every ${source} row × every ${target} row with the same key). Only use it as a filter, not a join path.`,
        }),
      });
    }

    const { steps, alternatives } = path;
    const tables = [source, ...steps.map((s) => s.to)];
    const single = steps.length === 1 ? steps[0]! : undefined;
    return ok({
      path_found: true,
      source_table: source,
      target_table: target,
      intermediate_tables: tables.slice(1, -1),
      // Top-level shortcut for the common direct case.
      ...(single && {
        join_type: single.join_type,
        join_condition: single.join_condition,
        relationship_type: single.relationship_type,
        cardinality: single.cardinality,
      }),
      joins: steps,
      sql: sqlSnippet(steps),
      mandt_handling: mandtNote(tables),
      notes: [
        ...steps.flatMap(joinNotes),
        ...(steps.length === 2 && steps[0]!.join_type === "LEFT JOIN" && steps[1]!.join_type === "INNER JOIN"
          ? [`The INNER JOIN to ${target} after a LEFT JOIN drops rows where ${steps[0]!.to} is missing — make it a LEFT JOIN too if you need to keep every ${source} row.`]
          : []),
      ],
      ...(alternatives.length > 0 && { alternative_intermediate_tables: alternatives }),
    });
  } catch (err) {
    const missing = (err as { missingTable?: string }).missingTable;
    return errorResult(err, {
      notFound: `Table '${missing ?? `${source} or ${target}`}' isn't in the QueryViz catalog. Use search_sap_tables to find the correct table name.`,
    });
  }
}

export function register(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    NAME,
    {
      title: "Get SAP join path",
      description:
        "Get the correct join between two SAP tables: the ON condition (with MANDT client handling), INNER vs LEFT join type, " +
        "relationship type, cardinality, and gotchas such as row multiplication or language filters on text tables. " +
        "If the tables aren't directly related, returns a path through one intermediate table. " +
        "Use whenever you write SQL or ABAP that joins SAP tables — don't guess SAP join keys.",
      inputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args, extra) => getJoinPath(args, deps, extra.signal),
  );
}
