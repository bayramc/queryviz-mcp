import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { QueryVizApiError } from "../client.js";
import { UNLOCK_STEPS, siteUrl } from "../config.js";
import { TEMPLATE_SLUG_PATTERN } from "../sap.js";
import type { GenerateQueryResponse, TemplateSummary } from "../types.js";
import { errorResult, fail, ok, type ToolDeps } from "./shared.js";

export const NAME = "generate_query";

export const inputSchema = {
  template_slug: z
    .string()
    .min(1)
    .max(150)
    .describe('Template slug, e.g. "open-po-gr-ir-status". Get it from explain_query_scenario.'),
  parameters: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
    .optional()
    .describe('Template parameters, e.g. {"client": "100", "company_code": "1000", "date_from": "2024-01-01", "date_to": "2024-12-31"}. Dates as YYYY-MM-DD.'),
  output_format: z.enum(["sql", "abap"]).optional().describe('"sql" (default) or "abap" (Open SQL SELECT).'),
  include_comments: z.boolean().optional().describe("Inline comments explaining each join and filter. Default true."),
};

export interface GenerateArgs {
  template_slug: string;
  parameters?: Record<string, string | number | boolean>;
  output_format?: "sql" | "abap";
  include_comments?: boolean;
}

async function freeTemplateHint(deps: ToolDeps, signal?: AbortSignal): Promise<string> {
  try {
    const free = (await deps.client.listTemplates(signal)).filter((t: TemplateSummary) => t.is_free);
    if (free.length === 0) return "";
    return ` Templates you can generate here without an account: ${free.map((t) => `${t.slug} (${t.title})`).join(", ")}.`;
  } catch {
    return "";
  }
}

export async function generateQuery(args: GenerateArgs, deps: ToolDeps, signal?: AbortSignal): Promise<CallToolResult> {
  const slug = args.template_slug.trim().toLowerCase();
  if (!TEMPLATE_SLUG_PATTERN.test(slug)) {
    return fail(`'${args.template_slug}' isn't a valid template slug. Use explain_query_scenario to find the right template.`);
  }
  const parameters = Object.fromEntries(
    Object.entries(args.parameters ?? {}).map(([k, v]) => [k, String(v).trim()]),
  );
  const output_format = args.output_format ?? "sql";
  const url = siteUrl.template(slug);

  try {
    const res = await deps.client.post<GenerateQueryResponse>(
      `/templates/${slug}/generate`,
      { parameters, output_format, include_comments: args.include_comments ?? true },
      signal,
    );
    return ok({ ...res, queryviz_url: url });
  } catch (err) {
    if (err instanceof QueryVizApiError && err.kind === "http") {
      if (err.status === 401 && !(err.detail && /api key/i.test(err.detail))) {
        return fail(
          `The '${slug}' template needs a QueryViz account. To use every template here: ${UNLOCK_STEPS} ` +
            `Or generate it in the browser at ${url}.` +
            (await freeTemplateHint(deps, signal)) +
            " You can still use get_table_details and get_join_path to build this query by hand.",
        );
      }
      if (err.status === 403) {
        return fail(
          `${err.detail ?? "Your QueryViz trial has ended."} Subscribe at ${siteUrl.pricing()}, or use get_table_details and get_join_path to build the query by hand.`,
        );
      }
      if (err.status === 400) {
        return fail(
          `${err.detail ?? "Invalid parameters."} Call explain_query_scenario with this template's topic to see its parameters (names, formats, examples), then retry.`,
        );
      }
    }
    return errorResult(err, {
      notFound: `Template '${slug}' not found. Use explain_query_scenario to find the right template for the use case.`,
    });
  }
}

export function register(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    NAME,
    {
      title: "Generate SAP query from template",
      description:
        "Generate a production-grade SQL or ABAP query from a QueryViz template for a common SAP reporting scenario " +
        "(open POs with GR/IR status, PO-to-invoice reconciliation, order-to-cash, vendor/customer aging, stock valuation, ...). " +
        "The query has correct joins, MANDT client handling, deletion-indicator filters and inline comments, plus gotchas and field descriptions. " +
        "Call explain_query_scenario first to get the template slug and its parameters. Most templates need a QueryViz account linked via an API key (free 14-day trial); the tool explains how if needed.",
      inputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    (args, extra) => generateQuery(args, deps, extra.signal),
  );
}
