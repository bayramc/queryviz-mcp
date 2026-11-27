// Live smoke test: spawns the built server over stdio (exactly as an editor
// would) and calls every tool against the real API. Run: npm run smoke
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const transport = new StdioClientTransport({ command: process.execPath, args: [entry], stderr: "inherit", env: { ...process.env } });
const client = new Client({ name: "smoke", version: "0.0.0" });
await client.connect(transport);

const calls = [
  ["search_sap_tables", { query: "purchase order", limit: 3 }],
  ["get_table_details", { table_name: "ekko" }],
  ["get_join_path", { source_table: "EKKO", target_table: "EKBE" }],
  ["get_join_path", { source_table: "EKKO", target_table: "BSEG" }],
  ["get_join_path", { source_table: "BKPF", target_table: "SKA1" }],
  ["get_s4_migration", { table_name: "BSEG" }],
  ["get_s4_migration", { table_name: "ACDOCA" }],
  ["explain_query_scenario", { scenario: "I need a vendor aging report" }],
  ["explain_query_scenario", { scenario: "open purchase orders with GR/IR status" }],
  ["generate_query", { template_slug: "open-po-gr-ir-status", parameters: { client: "100", company_code: "1000", date_from: "2024-01-01", date_to: "2024-12-31" } }],
  ["generate_query", { template_slug: "vendor-open-items-aging", parameters: { client: "100", company_code: "1000" } }],
];

let failures = 0;
for (const [name, args] of calls) {
  const started = Date.now();
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "";
  const tag = res.isError ? "ERR" : "ok ";
  console.log(`\n── ${tag} ${name}(${JSON.stringify(args)}) ${Date.now() - started}ms`);
  console.log(text.length > 900 ? text.slice(0, 900) + "\n…" : text);
  // The paid-template call is expected to return a friendly account error.
  if (res.isError && !(name === "generate_query" && args.template_slug !== "open-po-gr-ir-status")) failures++;
}
await client.close();
console.log(failures ? `\n${failures} unexpected failure(s)` : "\nAll smoke calls behaved as expected.");
process.exit(failures ? 1 : 0);
