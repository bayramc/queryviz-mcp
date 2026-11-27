import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { readConfig, writeConfig, configPath } from "./auth.js";
import { siteUrl } from "./config.js";

const ADD_CMD = "claude mcp add queryviz -- npx -y queryviz-mcp@latest";

/** `npx queryviz-mcp setup` — interactive API key configuration. Runs on a TTY, never under an MCP client. */
export async function runSetup(): Promise<void> {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    stdout.write("\nQueryViz MCP server setup\n─────────────────────────\n");
    stdout.write("A key links the server to your QueryViz account: every query template during your free 14-day trial\n(then with a subscription), plus a higher rate limit. Without a key, everything except the paid templates still works.\n");
    stdout.write(`Get your key at: ${siteUrl.account()}\n\n`);

    const existing = (await readConfig()).apiKey;
    if (typeof existing === "string" && existing) {
      stdout.write(`A key is already saved (${existing.slice(0, 8)}…). Enter a new one to replace it.\n`);
    }
    const key = (await rl.question("Paste your API key (or press Enter to skip): ")).trim();

    if (key) {
      if (!key.startsWith("qv_")) {
        stdout.write("Note: QueryViz keys start with \"qv_\" — saving it anyway.\n");
      }
      const path = await writeConfig({ apiKey: key });
      stdout.write(`\n✓ API key saved to ${path}\n✓ The MCP server will use it automatically.\n`);
    } else {
      stdout.write(`\nSkipped. You can add a key later by re-running setup or editing ${configPath()}.\n`);
    }
    stdout.write(`\nTo add QueryViz to Claude Code:\n  ${ADD_CMD}\n\nOther editors: ${siteUrl.mcp()}\n\n`);
  } finally {
    rl.close();
  }
}
