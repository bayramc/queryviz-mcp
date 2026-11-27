/**
 * Keyword matcher from a free-text business scenario to a query template.
 * Deliberately simple and deterministic: the calling model has already
 * distilled the user's intent, so token overlap + SAP synonyms is enough.
 */

import type { TemplateSummary } from "./types.js";

const STOPWORDS = new Set([
  "a", "an", "the", "i", "we", "me", "my", "our", "need", "want", "get", "show", "list", "find", "give",
  "for", "of", "to", "in", "on", "by", "with", "and", "or", "all", "from", "query", "sql", "abap", "sap",
  "report", "reporting", "data", "table", "tables", "how", "do", "can", "you", "please", "build", "write",
  "which", "what", "that", "is", "are", "per", "each",
]);

/** Expansions applied to scenario tokens (consultant shorthand → catalog vocabulary). */
const SYNONYMS: Record<string, string[]> = {
  po: ["purchase", "order"],
  pos: ["purchase", "order"],
  pr: ["purchase", "requisition"],
  so: ["sales", "order"],
  ap: ["vendor", "payable"],
  ar: ["customer", "receivable"],
  gr: ["goods", "receipt"],
  ir: ["invoice", "receipt"],
  grir: ["goods", "receipt", "invoice"],
  supplier: ["vendor"],
  suppliers: ["vendor"],
  creditor: ["vendor"],
  debtor: ["customer"],
  payable: ["vendor"],
  payables: ["vendor"],
  receivable: ["customer"],
  receivables: ["customer"],
  ageing: ["aging"],
  overdue: ["aging", "open"],
  outstanding: ["open"],
  unpaid: ["open"],
  inventory: ["stock"],
  warehouse: ["stock", "movement"],
  billing: ["billing", "invoice"],
  revenue: ["billing", "revenue"],
  otc: ["order", "cash"],
  o2c: ["order", "cash"],
  p2p: ["procure", "pay"],
  gl: ["fi", "document", "line", "item"],
  ledger: ["fi", "document", "journal"],
  journal: ["journal", "fi", "document"],
  accounting: ["fi", "document"],
  bom: ["component"],
  manufacturing: ["production"],
  shop: ["production"],
  backlog: ["backlog", "open"],
  requisition: ["requisition"],
  tax: ["tax"],
  vat: ["tax"],
  payment: ["payment"],
  payments: ["payment"],
  cost: ["cost"],
  costs: ["cost"],
  delivery: ["delivery"],
  deliveries: ["delivery"],
  shipping: ["delivery"],
  reconcile: ["reconciliation"],
  reconciling: ["reconciliation"],
  match: ["reconciliation"],
  matching: ["reconciliation"],
};

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/g\/l/g, "gl")
    .replace(/gr\/ir/g, "grir")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((t) => (t.length > 3 && t.endsWith("s") && !t.endsWith("ss") ? t.slice(0, -1) : t));
}

function expand(tokens: string[]): Set<string> {
  const out = new Set<string>();
  for (const t of tokens) {
    if (STOPWORDS.has(t)) continue;
    out.add(t);
    for (const s of SYNONYMS[t] ?? []) out.add(s);
  }
  return out;
}

export interface ScoredTemplate {
  template: TemplateSummary;
  score: number;
}

export function scoreTemplates(scenario: string, templates: TemplateSummary[]): ScoredTemplate[] {
  const raw = scenario.toUpperCase();
  const terms = expand(tokenize(scenario));

  return templates
    .map((template) => {
      const title = new Set(tokenize(template.title));
      const slug = new Set(tokenize(template.slug.replace(/-/g, " ")));
      const desc = new Set(tokenize(template.description ?? ""));
      let score = 0;
      for (const term of terms) {
        if (title.has(term)) score += 3;
        else if (slug.has(term)) score += 2;
        else if (desc.has(term)) score += 1;
      }
      // Table names mentioned verbatim ("EKKO", "BSEG") are strong signals.
      for (const table of template.tables_used) {
        if (new RegExp(`\\b${table}\\b`).test(raw)) score += 4;
      }
      // Module mentioned verbatim ("in SD", "FI").
      for (const mod of template.modules) {
        if (new RegExp(`\\b${mod}\\b`).test(scenario)) score += 1;
      }
      return { template, score };
    })
    .sort((a, b) => b.score - a.score || a.template.sort_order - b.template.sort_order);
}

export function confidence(scored: ScoredTemplate[]): "high" | "medium" | "low" | "none" {
  const best = scored[0]?.score ?? 0;
  const second = scored[1]?.score ?? 0;
  if (best === 0) return "none";
  if (best >= 6 && best >= second * 1.5) return "high";
  if (best >= 3) return "medium";
  return "low";
}
