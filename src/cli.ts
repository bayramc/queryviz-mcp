import { VERSION, siteUrl } from "./config.js";

export const HELP = `queryviz-mcp ${VERSION} — SAP table intelligence for AI coding assistants

Usage:
  queryviz-mcp                   Start the MCP server on stdio (what your editor runs)
  queryviz-mcp setup             Save an API key to ~/.queryviz/config.json
  queryviz-mcp --api-key <key>   Start with an explicit API key
  queryviz-mcp --help | --version

Environment:
  QUERYVIZ_API_KEY   API key (optional; higher rate limits)
  QUERYVIZ_API_URL   API base URL override (default: production)

Claude Code:  claude mcp add queryviz -- npx -y queryviz-mcp@latest
Docs:         ${siteUrl.mcp()}
`;

export function parseArgs(argv: string[]): { command: "serve" | "setup" | "help" | "version"; apiKey?: string } {
  let apiKey: string | undefined;
  let command: "serve" | "setup" | "help" | "version" = "serve";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "setup") command = "setup";
    else if (arg === "--help" || arg === "-h") command = "help";
    else if (arg === "--version" || arg === "-v") command = "version";
    else if (arg === "--api-key") {
      apiKey = argv[++i];
      if (!apiKey || apiKey.startsWith("-")) throw new Error("--api-key needs a value, e.g. --api-key qv_abc123");
    }
    else if (arg.startsWith("--api-key=")) apiKey = arg.slice("--api-key=".length);
    else throw new Error(`Unknown argument: ${arg}\n\n${HELP}`);
  }
  return { command, apiKey };
}

