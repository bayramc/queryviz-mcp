import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { UNLOCK_STEPS, siteUrl } from "../config.js";
import { confidence, scoreTemplates } from "../match.js";
import { mandtNote } from "../sap.js";
import type { TemplateDetail } from "../types.js";
import { READ_ONLY_ANNOTATIONS, errorResult, fail, ok, type ToolDeps } from "./shared.js";

export const NAME = "explain_query_scenario";

export const inputSchema = {
  scenario: z
    .string()
    .min(1)
    .max(500)
    .describe('Business scenario in plain words, e.g. "vendor aging report", "purchase order to invoice reconciliation", "open sales orders not yet delivered".'),
};

function joinChainSummary(t: TemplateDetail): string {
  if (t.join_chain && t.join_chain.length > 0) {
    return t.join_chain
      .map((s) => `${s.from} → ${s.join_type} ${s.to} ON ${s.on.map((c) => `${c.left} = ${c.right}`).join(" AND ")}`)
      .join("\n");
  }
  return t.tables_used.join(" → ");
}

export async function explainScenario(
  args: { scenario: string },
  deps: ToolDeps,
  signal?: AbortSignal,
): Promise<CallToolResult> {
  const scenario = args.scenario.trim();
  if (!scenario) return fail("scenario is required — describe the report or data the user needs.");

  try {
    const templates = await deps.client.listTemplates(signal);
    const scored = scoreTemplates(scenario, templates);
    const level = confidence(scored);

    if (level === "none") {
      return ok({
        matched_template: null,
        match_confidence: "none",
        explanation:
          "No template clearly matches this scenario. Pick one from available_templates if it fits; otherwise build the query by hand with search_sap_tables, get_table_details and get_join_path.",
        available_templates: templates.map((t) => ({ slug: t.slug, title: t.title, tables_used: t.tables_used })),
        queryviz_url: siteUrl.templates(),
      });
    }

    const best = scored[0]!.template;
    const detail = await deps.client.get<TemplateDetail>(`/templates/${best.slug}`, undefined, signal);
    const locked = detail.join_chain === null;

    return ok({
      matched_template: {
        slug: detail.slug,
        title: detail.title,
        description: detail.description,
        modules: detail.modules,
        difficulty: detail.difficulty,
        tables_used: detail.tables_used,
      },
      match_confidence: level,
      explanation:
        `"${detail.title}" joins ${detail.tables_used.join(", ")}.` +
        (level === "low" ? " The match is weak — check alternative_templates or confirm with the user before generating." : ""),
      join_chain_summary: joinChainSummary(detail),
      join_steps: (detail.join_chain ?? []).map((s) => ({ from: s.from, to: s.to, join_type: s.join_type, why: s.explanation })),
      mandt_handling: mandtNote(detail.tables_used),
      gotchas: detail.gotchas ?? [],
      required_parameters: detail.parameters.map((p) => ({
        name: p.param_name,
        label: p.param_label,
        data_type: p.data_type,
        is_required: p.is_required,
        placeholder: p.placeholder,
        default_value: p.default_value,
        field_reference: p.field_reference,
      })),
      access: detail.is_free
        ? "free — generate_query works for this template without an account"
        : !locked
          ? "included with the QueryViz account linked to this API key — generate_query will work"
          : deps.client.hasApiKey
            ? `the trial on the account linked to this API key has ended — subscribe at ${siteUrl.pricing()} to generate it`
            : `requires a QueryViz account. ${UNLOCK_STEPS}`,
      ...(locked && {
        note: "Full join conditions and gotchas for this template need account access. Meanwhile, use get_join_path on consecutive tables in tables_used for the join conditions.",
      }),
      alternative_templates: scored
        .slice(1)
        .filter((s) => s.score > 0)
        .slice(0, 3)
        .map((s) => ({ slug: s.template.slug, title: s.template.title })),
      next_step: `Call generate_query with template_slug "${detail.slug}" and the parameters above.`,
      queryviz_url: siteUrl.template(detail.slug),
    });
  } catch (err) {
    return errorResult(err);
  }
}

export function register(server: McpServer, deps: ToolDeps): void {
  server.registerTool(
    NAME,
    {
      title: "Explain SAP query scenario",
      description:
        "Match a business reporting need (e.g. \"vendor aging report\", \"PO to invoice reconciliation\", \"material stock by plant\") " +
        "to the best QueryViz query template, and explain its tables, join chain, gotchas, and the parameters generate_query needs. " +
        "Use this before generate_query, and whenever the user describes what data they want rather than which tables.",
      inputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args, extra) => explainScenario(args, deps, extra.signal),
  );
}
