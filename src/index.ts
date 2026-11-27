#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { resolveApiKey } from "./auth.js";
import { QueryVizClient } from "./client.js";
import { VERSION, resolveApiBase } from "./config.js";
import { createServer } from "./server.js";
import { runSetup } from "./setup.js";
import { HELP, parseArgs } from "./cli.js";


async function main(): Promise<void> {
  const { command, apiKey: flagKey } = parseArgs(process.argv.slice(2));

  if (command === "help") return void process.stdout.write(HELP);
  if (command === "version") return void process.stdout.write(`${VERSION}\n`);
  if (command === "setup") return runSetup();

  // stdout carries the MCP protocol from here on — log to stderr only.
  const { apiKey, source } = await resolveApiKey({ flag: flagKey });
  const baseUrl = resolveApiBase();
  const client = new QueryVizClient({ baseUrl, apiKey });
  const server = createServer(client);

  await server.connect(new StdioServerTransport());
  console.error(
    `queryviz-mcp ${VERSION} running on stdio (API: ${baseUrl}, key: ${source === "none" ? "none — anonymous" : `from ${source}`})`,
  );

  const shutdown = () => {
    server.close().finally(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  process.stdin.on("close", shutdown);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
