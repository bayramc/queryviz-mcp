/**
 * SAP conventions used to turn catalog relationships into correct joins.
 * Mirrors frontend/src/lib/sapConventions.ts and the builder's join rules so the
 * MCP server and the web app give the same answer.
 */

import type { RelationshipResponse } from "./types.js";

/** Same pattern the backend enforces on /tables/{name}. */
export const TABLE_NAME_PATTERN = /^[A-Z0-9_]{1,30}$/;
export const TEMPLATE_SLUG_PATTERN = /^[a-z0-9-]{1,150}$/;

/**
 * Rare cross-client standard tables. Every other table in the QueryViz catalog
 * is client-dependent and carries MANDT — even where the curated field list
 * doesn't show the MANDT row.
 */
export const CLIENT_INDEPENDENT_TABLES = new Set([
  "TADIR", "DD02L", "DD03L", "DD04L", "TRDIR", "TDEVC", "E070", "E071",
]);

/**
 * Tables whose client column isn't called MANDT. Mirrors
 * frontend/src/lib/sapConventions.ts — keep the two lists identical.
 * A join on `ACDOCA.MANDT` fails with "invalid column name".
 */
export const CLIENT_COLUMN_OVERRIDES: Record<string, string> = {
  // Universal Journal and the New G/L tables
  ACDOCA: "RCLNT",
  ACDOCP: "RCLNT",
  FAGLFLEXA: "RCLNT",
  FAGLFLEXT: "RCLNT",
  GLT0: "RCLNT",
  // Business Address Services and Business Partner
  ADRC: "CLIENT",
  ADR2: "CLIENT",
  ADR3: "CLIENT",
  ADR6: "CLIENT",
  BUT000: "CLIENT",
  BUT020: "CLIENT",
  BUT100: "CLIENT",
  BUT0ID: "CLIENT",
  // S/4HANA pricing conditions
  PRCD_ELEMENTS: "CLIENT",
  // Change documents
  CDHDR: "MANDANT",
  CDPOS: "MANDANT",
};

const CLIENT_COLUMN_NAMES = new Set(["MANDT", "CLIENT", "RCLNT", "MANDANT"]);

/** The client column of a table: MANDT unless SAP named it differently. */
export function clientColumn(table: string): string {
  return CLIENT_COLUMN_OVERRIDES[table] ?? "MANDT";
}

export function isClientDependent(table: string): boolean {
  return !CLIENT_INDEPENDENT_TABLES.has(table);
}

export function normalizeTableName(raw: string): string {
  return raw.trim().toUpperCase();
}

/** Preference order when several relationships connect the same tables. */
const TYPE_RANK: Record<string, number> = {
  header_item: 0,
  history: 1,
  text: 2, // more specific than the master_lookup often stored in reverse (MAKT→MARA)
  master_lookup: 3,
  config: 4,
};

export function relationshipRank(rel: RelationshipResponse): number {
  return TYPE_RANK[rel.relationship_type] ?? 5;
}

/** header_item → INNER (an item never exists without its header); everything else is optional → LEFT. */
export function joinTypeFor(relationshipType: string): "INNER JOIN" | "LEFT JOIN" {
  return relationshipType === "header_item" ? "INNER JOIN" : "LEFT JOIN";
}

function flipCardinality(c: string | null): string | null {
  if (!c) return c;
  const m = /^\s*([^:]+)\s*:\s*([^:]+)\s*$/.exec(c);
  return m ? `${m[2]}:${m[1]}` : c;
}

export interface JoinStep {
  from: string;
  to: string;
  join_type: "INNER JOIN" | "LEFT JOIN";
  join_condition: string;
  relationship_type: string;
  cardinality: string | null;
  join_fields: string;
}

/**
 * Orient a stored relationship so it reads `from` → `to`, with the client
 * column first where both sides are client-dependent. The column name comes
 * from clientColumn(), not from the catalog row, which records ACDOCA and the
 * business partner tables as MANDT.
 */
export function orientJoin(rel: RelationshipResponse, from: string, to: string): JoinStep {
  const forward = rel.source_table_name === from;
  const fromFields = forward ? rel.source_fields : rel.target_fields;
  const toFields = forward ? rel.target_fields : rel.source_fields;

  const pairs: [string, string][] = [];
  const n = Math.min(fromFields.length, toFields.length);
  for (let i = 0; i < n; i++) {
    const a = fromFields[i]!;
    const b = toFields[i]!;
    // A stored client pair is rebuilt below with the right column names.
    if (CLIENT_COLUMN_NAMES.has(a) && CLIENT_COLUMN_NAMES.has(b)) continue;
    pairs.push([a, b]);
  }

  if (isClientDependent(from) && isClientDependent(to)) {
    pairs.unshift([clientColumn(from), clientColumn(to)]);
  }

  return {
    from,
    to,
    join_type: joinTypeFor(rel.relationship_type),
    join_condition: pairs.map(([a, b]) => `${from}.${a} = ${to}.${b}`).join(" AND "),
    relationship_type: rel.relationship_type,
    cardinality: forward ? rel.cardinality : flipCardinality(rel.cardinality),
    join_fields: pairs.map(([a, b]) => (a === b ? a : `${a}=${b}`)).join(" + "),
  };
}

export function otherTable(rel: RelationshipResponse, table: string): string {
  return rel.source_table_name === table ? rel.target_table_name : rel.source_table_name;
}

export function mandtNote(tables: string[]): string {
  const dependent = tables.filter(isClientDependent);
  if (dependent.length === 0) {
    return "These tables are cross-client (no MANDT column) — no client handling needed.";
  }
  if (dependent.length < tables.length) {
    return `Only ${dependent.join(", ")} are client-dependent: join the client column (${dependent.map((t) => `${t}.${clientColumn(t)}`).join(", ")}) between those, and filter on it with '<client>'.`;
  }
  const driving = tables[0]!;
  const renamed = dependent.filter((t) => clientColumn(t) !== "MANDT");
  const renamedNote =
    renamed.length > 0
      ? ` Note the column name: ${renamed.map((t) => `${t}.${clientColumn(t)}`).join(", ")} (not MANDT).`
      : "";
  return `All tables are client-dependent: every join includes the client column, and the driving table (${driving}) should be filtered with ${driving}.${clientColumn(driving)} = '<client>'.${renamedNote} In ABAP Open SQL, omit the client column entirely — the client is handled automatically.`;
}

/**
 * Master tables whose key holds a column the usual join doesn't cover. Joining
 * on the business key alone runs fine and returns one row per value of the
 * missing column. Checked against the join condition, so a relationship that
 * already carries the column stays quiet.
 */
const EXTRA_KEY_COLUMNS: Record<string, { column: string; note: string }[]> = {
  SKA1: [{ column: "KTOPL", note: "SKA1 is keyed by chart of accounts: add SKA1.KTOPL = '<chart>' to the ON clause (a company code's chart is T001.KTOPL), or join SKB1 on BUKRS + SAKNR instead. Without it an account that exists in several charts returns one row per chart." }],
  SKAT: [{ column: "KTOPL", note: "SKAT is keyed by chart of accounts as well as language: add SKAT.KTOPL = '<chart>' to the ON clause, or the same account number from another chart matches too." }],
  CSKS: [
    { column: "KOKRS", note: "CSKS is keyed by controlling area: add CSKS.KOKRS = '<controlling area>' to the ON clause." },
    { column: "DATBI", note: "CSKS is time-dependent (one row per validity period ending at DATBI): add a validity filter such as CSKS.DATBI >= '<key date>' AND CSKS.DATAB <= '<key date>' to the ON clause, or a cost center with several periods multiplies rows." },
  ],
  CSKT: [
    { column: "KOKRS", note: "CSKT is keyed by controlling area: add CSKT.KOKRS = '<controlling area>' to the ON clause." },
    { column: "DATBI", note: "CSKT is time-dependent: pick one validity period (CSKT.DATBI >= '<key date>') in the ON clause, or each cost center repeats per period." },
  ],
  CEPC: [
    { column: "KOKRS", note: "CEPC is keyed by controlling area: add CEPC.KOKRS = '<controlling area>' to the ON clause." },
    { column: "DATBI", note: "CEPC is time-dependent (one row per validity period ending at DATBI): add a validity filter to the ON clause, or a profit centre with several periods multiplies rows." },
  ],
};

function extraKeyNotes(step: JoinStep): string[] {
  return [step.to, step.from].flatMap((table) =>
    (EXTRA_KEY_COLUMNS[table] ?? [])
      .filter(({ column }) => !new RegExp(`\\b${table}\\.${column}\\b`).test(step.join_condition))
      .map(({ note }) => note),
  );
}

/** Consultant-grade warnings keyed on what a join does to the result set. */
export function joinNotes(step: JoinStep): string[] {
  const notes: string[] = [];
  const card = step.cardinality?.replace(/\s/g, "");
  if (step.relationship_type === "history") {
    notes.push(`${step.to} holds one row per event (e.g. each goods receipt, invoice, reversal) — expect several rows per ${step.from} row; aggregate before joining further if you need one line per document.`);
  } else if (card === "1:N" && step.relationship_type !== "text") {
    notes.push(`1:N join — the result has one row per ${step.to} row, so header-level amounts from ${step.from} repeat on every row; don't SUM them.`);
  }
  if (step.relationship_type === "text") {
    notes.push(`${step.to} is a text table with one row per language — add ${step.to}.SPRAS = '<language>' (e.g. 'E') to the ON clause, not the WHERE clause, or the LEFT JOIN becomes an INNER JOIN and you get duplicates.`);
  }
  notes.push(...extraKeyNotes(step));
  if (step.join_type === "LEFT JOIN") {
    notes.push(`LEFT JOIN: put any filter on ${step.to} columns in the ON clause; a WHERE filter on ${step.to} silently turns it into an INNER JOIN.`);
  }
  return notes;
}
