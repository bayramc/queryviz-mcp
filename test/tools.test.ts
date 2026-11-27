import { describe, expect, it } from "vitest";
import { explainScenario } from "../src/tools/explainScenario.js";
import { generateQuery } from "../src/tools/generateQuery.js";
import { getJoinPath } from "../src/tools/getJoinPath.js";
import { getS4Migration } from "../src/tools/getS4Migration.js";
import { getTableDetails } from "../src/tools/getTableDetails.js";
import { searchTables } from "../src/tools/searchTables.js";
import { fixture, json, makeClient, text } from "./helpers.js";

const templates = fixture<any[]>("templates");

describe("search_sap_tables", () => {
  it("passes query/module/limit and trims noise from results", async () => {
    const { deps, calls } = makeClient({
      "GET /search": {
        body: {
          query: "purchase order",
          results: [{ table_name: "EKKO", description: "Purchasing Document Header", module_code: "MM", module_color: "#22C55E", category: "Transaction", rank: 0.9 }],
          cds_results: [{ view_name: "I_PurchaseOrder", description: "PO header", view_type: "composite", module_code: "MM", rank: 1.7 }],
          total: 1,
        },
      },
    });
    const out = json(await searchTables({ query: " purchase order ", module: "mm" }, deps));
    expect(calls[0]!.url.searchParams.get("q")).toBe("purchase order");
    expect(calls[0]!.url.searchParams.get("module")).toBe("MM");
    expect(calls[0]!.url.searchParams.get("limit")).toBe("10");
    expect(out.results[0]).toEqual({
      table_name: "EKKO",
      description: "Purchasing Document Header",
      module_code: "MM",
      category: "Transaction",
      queryviz_url: "https://queryviz.io/tables/EKKO",
    });
    expect(out.cds_results[0].view_name).toBe("I_PurchaseOrder");
  });

  it("gives a hint on zero results", async () => {
    const { deps } = makeClient({ "GET /search": { body: { query: "zzz", results: [], cds_results: [], total: 0 } } });
    expect(json(await searchTables({ query: "zzz" }, deps)).hint).toMatch(/broader/);
  });

  it("says so when the results only match individual words", async () => {
    const body = {
      query: "purchase order schedule lines",
      results: [{ table_name: "EKET", description: "Scheduling Agreement Schedule Lines", module_code: "MM", category: "Transaction" }],
      cds_results: [],
      total: 1,
    };
    const partial = makeClient({ "GET /search": { body: { ...body, partial_match: true } } });
    const out = json(await searchTables({ query: "purchase order schedule lines" }, partial.deps));
    expect(out.results[0].table_name).toBe("EKET");
    expect(out.match_note).toMatch(/individual words/);

    const exact = makeClient({ "GET /search": { body } });
    expect(json(await searchTables({ query: "purchase order schedule lines" }, exact.deps)).match_note).toBeUndefined();
  });

  it("rejects a blank query", async () => {
    const { deps } = makeClient({});
    expect((await searchTables({ query: "   " }, deps)).isError).toBe(true);
  });

  it("maps rate limits to an actionable message", async () => {
    const { deps } = makeClient({ "GET /search": { status: 429, body: { detail: "Rate limit exceeded" }, headers: { "retry-after": "12" } } });
    const res = await searchTables({ query: "ekko" }, deps);
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(/Try again in 12s.*queryviz\.io\/mcp/);
  });
});

describe("get_table_details", () => {
  it("uppercases, dedupes relationships, adds MANDT and related templates", async () => {
    const { deps, calls } = makeClient({
      "GET /tables/EKKO": { body: fixture("table-ekko") },
      "GET /templates": { body: templates },
    });
    const out = json(await getTableDetails({ table_name: " ekko " }, deps));
    expect(calls.some((c) => c.url.pathname === "/api/tables/EKKO")).toBe(true);
    expect(out.client_dependent).toBe(true);
    expect(out.id).toBeUndefined();
    const ekpo = out.relationships.filter((r: any) => r.related_table === "EKPO");
    expect(ekpo).toHaveLength(1); // stored in both directions, reported once
    expect(ekpo[0]).toMatchObject({
      direction: "outgoing",
      join_type: "INNER JOIN",
      join_condition: "EKKO.MANDT = EKPO.MANDT AND EKKO.EBELN = EKPO.EBELN",
    });
    expect(out.related_templates.map((t: any) => t.slug)).toContain("open-po-gr-ir-status");
  });

  it("still answers when the template list is unavailable", async () => {
    const { deps } = makeClient({
      "GET /tables/EKKO": { body: fixture("table-ekko") },
      "GET /templates": { status: 500, body: {} },
    });
    expect(json(await getTableDetails({ table_name: "EKKO" }, deps)).related_templates).toEqual([]);
  });

  it("explains a missing table", async () => {
    const { deps } = makeClient({ "GET /templates": { body: templates } });
    const res = await getTableDetails({ table_name: "ZZZ" }, deps);
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(/'ZZZ' isn't in the QueryViz catalog.*search_sap_tables/);
  });

  it("rejects namespaced names before calling the API", async () => {
    const { deps, calls } = makeClient({});
    const res = await getTableDetails({ table_name: "/SAPDS/EKKO" }, deps);
    expect(res.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe("get_join_path", () => {
  const routes = {
    "GET /tables/EKKO/relationships": { body: fixture("rels-ekko") },
    "GET /tables/EKBE/relationships": { body: fixture("rels-ekbe") },
    "GET /tables/BSEG/relationships": { body: fixture("rels-bseg") },
    "GET /tables/MARA/relationships": { body: fixture("rels-mara") },
    "GET /tables/MAKT/relationships": { body: fixture("rels-makt") },
  };

  it("finds a direct join, oriented source → target", async () => {
    const { deps } = makeClient(routes);
    const out = json(await getJoinPath({ source_table: "ekko", target_table: "EKBE" }, deps));
    expect(out).toMatchObject({
      path_found: true,
      join_type: "LEFT JOIN",
      join_condition: "EKKO.MANDT = EKBE.MANDT AND EKKO.EBELN = EKBE.EBELN",
      relationship_type: "history",
      intermediate_tables: [],
    });
    expect(out.sql).toBe("FROM EKKO\nLEFT JOIN EKBE ON EKKO.MANDT = EKBE.MANDT AND EKKO.EBELN = EKBE.EBELN");
    expect(out.notes.join(" ")).toMatch(/one row per event/);
  });

  it("adds the language warning for text tables", async () => {
    const { deps } = makeClient(routes);
    const out = json(await getJoinPath({ source_table: "MARA", target_table: "MAKT" }, deps));
    expect(out.join_type).toBe("LEFT JOIN");
    expect(out.notes.join(" ")).toMatch(/SPRAS/);
  });

  it("never routes through shared master data (EKKO and BSEG both reference LFA1)", async () => {
    const { deps } = makeClient(routes);
    const out = json(await getJoinPath({ source_table: "EKKO", target_table: "BSEG" }, deps));
    expect(out.path_found).toBe(false);
    expect(out.shared_master_data).toContain("LFA1");
    expect(out.shared_master_data_warning).toMatch(/multiplies rows/);
  });

  it("finds a one-hop document path", async () => {
    const synthetic = makeClient({
      "GET /tables/AAA/relationships": {
        body: [{ id: 1, source_table_name: "AAA", target_table_name: "BBB", relationship_type: "header_item", source_fields: ["K"], target_fields: ["K"], cardinality: "1:N" }],
      },
      "GET /tables/CCC/relationships": {
        body: [{ id: 2, source_table_name: "BBB", target_table_name: "CCC", relationship_type: "history", source_fields: ["K", "P"], target_fields: ["K", "P"], cardinality: "1:N" }],
      },
    });
    const out = json(await getJoinPath({ source_table: "AAA", target_table: "CCC" }, synthetic.deps));
    expect(out.path_found).toBe(true);
    expect(out.intermediate_tables).toEqual(["BBB"]);
    expect(out.sql).toBe(
      "FROM AAA\nINNER JOIN BBB ON AAA.MANDT = BBB.MANDT AND AAA.K = BBB.K\nLEFT JOIN CCC ON BBB.MANDT = CCC.MANDT AND BBB.K = CCC.K AND BBB.P = CCC.P",
    );
    expect(out.join_condition).toBeUndefined();
  });

  it("names the missing table on 404", async () => {
    const { deps } = makeClient(routes);
    const res = await getJoinPath({ source_table: "EKKO", target_table: "NOPE" }, deps);
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(/'NOPE'/);
  });

  it("rejects identical tables", async () => {
    const { deps } = makeClient(routes);
    expect((await getJoinPath({ source_table: "ekko", target_table: "EKKO" }, deps)).isError).toBe(true);
  });
});

describe("get_s4_migration", () => {
  it("returns the mapping", async () => {
    const { deps } = makeClient({
      "GET /tables/BSEG/s4-mapping": {
        body: { id: 1, ecc_table: "BSEG", ecc_table_description: "Accounting Document Segment", module_code: "FI", module_name: "Financial Accounting", s4_table: "ACDOCA", s4_table_description: "Universal Journal", mapping_type: "replaced_by", notes: "n", key_differences: ["k"] },
      },
    });
    const out = json(await getS4Migration({ table_name: "bseg" }, deps));
    expect(out).toMatchObject({ mapping_found: true, s4_table: "ACDOCA", mapping_type: "replaced_by" });
    expect(out.id).toBeUndefined();
  });

  it("treats an unmapped table as an answer, not an error", async () => {
    const { deps } = makeClient({});
    const res = await getS4Migration({ table_name: "ACDOCA" }, deps);
    expect(res.isError).toBeFalsy();
    expect(json(res)).toMatchObject({ mapping_found: false, ecc_table: "ACDOCA" });
  });
});

describe("generate_query", () => {
  it("posts parameters as strings with defaults and adds a deep link", async () => {
    const { deps, calls } = makeClient({
      "POST /templates/open-po-gr-ir-status/generate": {
        body: { query: "SELECT 1", tables_used: ["EKKO"], join_explanation: "", gotchas: [], field_descriptions: {}, parameters_used: {}, output_format: "sql" },
      },
    });
    const out = json(await generateQuery({ template_slug: "Open-PO-GR-IR-Status", parameters: { client: 100, company_code: "1000 " } }, deps));
    expect(calls[0]!.body).toEqual({ parameters: { client: "100", company_code: "1000" }, output_format: "sql", include_comments: true });
    expect(out.queryviz_url).toBe("https://queryviz.io/templates/open-po-gr-ir-status");
  });

  it("explains the account requirement and lists free templates on 401", async () => {
    const { deps } = makeClient({
      "POST /templates/vendor-open-items-aging/generate": { status: 401, body: { detail: "Account required." } },
      "GET /templates": { body: templates },
    });
    const res = await generateQuery({ template_slug: "vendor-open-items-aging", parameters: {} }, deps);
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(/needs a QueryViz account.*API key.*queryviz-mcp setup.*queryviz\.io\/templates\/vendor-open-items-aging.*open-po-gr-ir-status/s);
  });

  it("passes missing-parameter errors through with a pointer", async () => {
    const { deps } = makeClient({
      "POST /templates/open-po-gr-ir-status/generate": { status: 400, body: { detail: "Missing required parameters: company_code" } },
    });
    const res = await generateQuery({ template_slug: "open-po-gr-ir-status", parameters: {} }, deps);
    expect(text(res)).toMatch(/Missing required parameters: company_code.*explain_query_scenario/s);
  });

  it("handles unknown templates", async () => {
    const { deps } = makeClient({});
    expect(text(await generateQuery({ template_slug: "nope" }, deps))).toMatch(/Template 'nope' not found/);
    expect((await generateQuery({ template_slug: "bad slug!" }, deps)).isError).toBe(true);
  });
});

describe("explain_query_scenario", () => {
  const routes = {
    "GET /templates": { body: templates },
    "GET /templates/vendor-open-items-aging": { body: fixture("template-vendor-aging") },
    "GET /templates/open-po-gr-ir-status": { body: fixture("template-open-po") },
  };

  it("matches a free template with full join chain and gotchas", async () => {
    const { deps } = makeClient(routes);
    const out = json(await explainScenario({ scenario: "open purchase orders with GR/IR status" }, deps));
    expect(out.matched_template.slug).toBe("open-po-gr-ir-status");
    expect(out.join_chain_summary).toMatch(/EKKO → INNER JOIN EKPO ON EKKO\.MANDT = EKPO\.MANDT/);
    expect(out.gotchas.length).toBeGreaterThan(0);
    expect(out.required_parameters.map((p: any) => p.name)).toContain("company_code");
    expect(out.access).toMatch(/^free/);
  });

  it("matches a paid template and falls back to the table chain", async () => {
    const { deps } = makeClient(routes);
    const out = json(await explainScenario({ scenario: "I need a vendor aging report" }, deps));
    expect(out.matched_template.slug).toBe("vendor-open-items-aging");
    expect(out.join_chain_summary).toBe("LFA1 → LFB1 → BSIK");
    expect(out.note).toMatch(/get_join_path/);
    expect(out.access).toMatch(/requires a QueryViz account.*API key/);
  });

  it("tells a keyed user their template is included", async () => {
    const unlocked = { ...fixture<any>("template-vendor-aging"), join_chain: [{ from: "LFA1", to: "LFB1", join_type: "INNER JOIN", on: [{ left: "LFA1.LIFNR", right: "LFB1.LIFNR" }] }], gotchas: ["g"] };
    const { deps } = makeClient({ "GET /templates": { body: templates }, "GET /templates/vendor-open-items-aging": { body: unlocked } }, { apiKey: "qv_x" });
    const out = json(await explainScenario({ scenario: "vendor aging report" }, deps));
    expect(out.access).toMatch(/included/);
    expect(out.note).toBeUndefined();
    expect(out.join_chain_summary).toMatch(/LFA1 → INNER JOIN LFB1/);
  });

  it("tells a keyed user whose trial ended to subscribe", async () => {
    const { deps } = makeClient(routes, { apiKey: "qv_x" });
    const out = json(await explainScenario({ scenario: "vendor aging report" }, deps));
    expect(out.access).toMatch(/trial .* has ended.*pricing/);
  });

  it("lists all templates when nothing matches", async () => {
    const { deps } = makeClient(routes);
    const out = json(await explainScenario({ scenario: "zebra quantum" }, deps));
    expect(out.matched_template).toBeNull();
    expect(out.available_templates).toHaveLength(templates.length);
  });
});
