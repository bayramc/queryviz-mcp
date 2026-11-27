import { describe, expect, it } from "vitest";
import { confidence, scoreTemplates } from "../src/match.js";
import { fixture } from "./helpers.js";

const templates = fixture<any[]>("templates");
const best = (q: string) => scoreTemplates(q, templates)[0]!.template.slug;

describe("scenario matching against the real template catalog", () => {
  it.each([
    ["vendor aging report", "vendor-open-items-aging"],
    ["AP open items by supplier", "vendor-open-items-aging"],
    ["customer ageing / overdue receivables", "customer-open-items-aging"],
    ["purchase order to invoice reconciliation", "po-invoice-reconciliation"],
    ["open POs with GR/IR status", "open-po-gr-ir-status"],
    ["sales order to delivery to billing", "order-to-cash-flow"],
    ["material stock and valuation by plant", "material-stock-valuation"],
    ["production order components and operations", "production-order-components"],
    ["goods movements for a material", "goods-movements-by-material"],
    ["vendor payment history", "vendor-payment-history"],
    ["query joining REGUH and PAYR", "vendor-payment-history"],
  ])("%s → %s", (q, slug) => {
    expect(best(q)).toBe(slug);
  });

  it("reports no confidence for unrelated text", () => {
    expect(confidence(scoreTemplates("zebra quantum", templates))).toBe("none");
  });
});
