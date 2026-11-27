import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/cli.js";
import { VERSION } from "../src/config.js";
import { createServer } from "../src/server.js";
import { makeClient } from "./helpers.js";

async function connect(routes: Parameters<typeof makeClient>[0] = {}) {
  const { client } = makeClient(routes);
  const server = createServer(client);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: "test", version: "0.0.0" });
  await Promise.all([server.connect(a), mcp.connect(b)]);
  return mcp;
}

describe("MCP server", () => {
  it("exposes the six tools with a stable public schema", async () => {
    const mcp = await connect();
    const { tools } = await mcp.listTools();
    const surface = tools.map((t) => ({
      name: t.name,
      required: t.inputSchema.required ?? [],
      properties: Object.keys(t.inputSchema.properties ?? {}),
      readOnly: t.annotations?.readOnlyHint,
    }));
    expect(surface).toMatchInlineSnapshot(`
      [
        {
          "name": "search_sap_tables",
          "properties": [
            "query",
            "module",
            "limit",
          ],
          "readOnly": true,
          "required": [
            "query",
          ],
        },
        {
          "name": "get_table_details",
          "properties": [
            "table_name",
          ],
          "readOnly": true,
          "required": [
            "table_name",
          ],
        },
        {
          "name": "get_join_path",
          "properties": [
            "source_table",
            "target_table",
          ],
          "readOnly": true,
          "required": [
            "source_table",
            "target_table",
          ],
        },
        {
          "name": "get_s4_migration",
          "properties": [
            "table_name",
          ],
          "readOnly": true,
          "required": [
            "table_name",
          ],
        },
        {
          "name": "generate_query",
          "properties": [
            "template_slug",
            "parameters",
            "output_format",
            "include_comments",
          ],
          "readOnly": true,
          "required": [
            "template_slug",
          ],
        },
        {
          "name": "explain_query_scenario",
          "properties": [
            "scenario",
          ],
          "readOnly": true,
          "required": [
            "scenario",
          ],
        },
      ]
    `);
    for (const t of tools) expect(t.description!.length).toBeGreaterThan(80);
  });

  it("serves instructions and calls a tool end to end", async () => {
    const mcp = await connect({
      "GET /tables/BSEG/s4-mapping": {
        body: { id: 1, ecc_table: "BSEG", s4_table: "ACDOCA", mapping_type: "replaced_by", notes: null, key_differences: null },
      },
    });
    expect(mcp.getInstructions()).toMatch(/QueryViz/);
    const res = await mcp.callTool({ name: "get_s4_migration", arguments: { table_name: "bseg" } });
    expect(JSON.parse((res.content as any)[0].text).s4_table).toBe("ACDOCA");
  });

  it("rejects invalid arguments via the input schema", async () => {
    const mcp = await connect();
    const res = await mcp.callTool({ name: "search_sap_tables", arguments: { query: "x", limit: 500 } });
    expect(res.isError).toBe(true);
  });
});

describe("package metadata", () => {
  it("VERSION matches package.json", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    expect(VERSION).toBe(pkg.version);
  });

  it("parses CLI arguments", () => {
    expect(parseArgs([])).toEqual({ command: "serve", apiKey: undefined });
    expect(parseArgs(["--api-key", "qv_1"])).toEqual({ command: "serve", apiKey: "qv_1" });
    expect(parseArgs(["--api-key=qv_2"])).toEqual({ command: "serve", apiKey: "qv_2" });
    expect(parseArgs(["setup"]).command).toBe("setup");
    expect(() => parseArgs(["--api-key"])).toThrow(/needs a value/);
    expect(() => parseArgs(["--bogus"])).toThrow(/Unknown argument/);
  });
});
