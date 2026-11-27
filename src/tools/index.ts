import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as explainScenario from "./explainScenario.js";
import * as generateQuery from "./generateQuery.js";
import * as getJoinPath from "./getJoinPath.js";
import * as getS4Migration from "./getS4Migration.js";
import * as getTableDetails from "./getTableDetails.js";
import * as searchTables from "./searchTables.js";
import type { ToolDeps } from "./shared.js";

export const TOOLS = [searchTables, getTableDetails, getJoinPath, getS4Migration, generateQuery, explainScenario];

export function registerAllTools(server: McpServer, deps: ToolDeps): void {
  for (const tool of TOOLS) tool.register(server, deps);
}
