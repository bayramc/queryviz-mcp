import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { QueryVizClient } from "./client.js";
import { VERSION } from "./config.js";
import { registerAllTools } from "./tools/index.js";

const INSTRUCTIONS =
  "QueryViz is a curated knowledge base of SAP ECC and S/4HANA tables: what they contain, how they join, and how they changed in S/4HANA. " +
  "Typical flow: search_sap_tables → get_table_details → get_join_path for writing joins by hand; or explain_query_scenario → generate_query " +
  "for a ready-made query for common reports. Prefer these tools over recalling SAP join keys from memory. " +
  "QueryViz does not connect to the user's SAP system — it returns table knowledge and query text, never live data.";

export function createServer(client: QueryVizClient): McpServer {
  const server = new McpServer(
    { name: "queryviz", title: "QueryViz — SAP table intelligence", version: VERSION, websiteUrl: "https://queryviz.io" },
    { instructions: INSTRUCTIONS },
  );
  registerAllTools(server, { client });
  return server;
}

export { QueryVizClient };
