import { describe, expect, it } from "vitest";
import { joinNotes, mandtNote, orientJoin } from "../src/sap.js";
import type { RelationshipResponse } from "../src/types.js";

const rel = (o: Partial<RelationshipResponse>): RelationshipResponse => ({
  id: 1,
  source_table_name: "EKKO",
  target_table_name: "EKPO",
  relationship_type: "header_item",
  source_fields: ["EBELN"],
  target_fields: ["EBELN"],
  cardinality: "1:N",
  ...o,
});

describe("orientJoin", () => {
  it("adds MANDT and uses INNER for header→item", () => {
    const s = orientJoin(rel({}), "EKKO", "EKPO");
    expect(s.join_condition).toBe("EKKO.MANDT = EKPO.MANDT AND EKKO.EBELN = EKPO.EBELN");
    expect(s.join_type).toBe("INNER JOIN");
    expect(s.cardinality).toBe("1:N");
    expect(s.join_fields).toBe("MANDT + EBELN");
  });

  it("reverses a stored relationship and flips cardinality", () => {
    const s = orientJoin(rel({}), "EKPO", "EKKO");
    expect(s.join_condition).toBe("EKPO.MANDT = EKKO.MANDT AND EKPO.EBELN = EKKO.EBELN");
    expect(s.cardinality).toBe("N:1");
  });

  it("pairs differently named fields", () => {
    const s = orientJoin(
      rel({ source_table_name: "BSEG", target_table_name: "SKA1", relationship_type: "master_lookup", source_fields: ["HKONT"], target_fields: ["SAKNR"], cardinality: "N:1" }),
      "SKA1",
      "BSEG",
    );
    expect(s.join_condition).toBe("SKA1.MANDT = BSEG.MANDT AND SKA1.SAKNR = BSEG.HKONT");
    expect(s.join_type).toBe("LEFT JOIN");
    expect(s.join_fields).toBe("MANDT + SAKNR=HKONT");
  });

  it("skips MANDT for cross-client tables and when already present", () => {
    expect(orientJoin(rel({ source_table_name: "DD02L", target_table_name: "DD03L" }), "DD02L", "DD03L").join_condition).toBe(
      "DD02L.EBELN = DD03L.EBELN",
    );
    const withMandt = orientJoin(rel({ source_fields: ["MANDT", "EBELN"], target_fields: ["MANDT", "EBELN"] }), "EKKO", "EKPO");
    expect(withMandt.join_condition.match(/MANDT/g)).toHaveLength(2);
  });
});

describe("client column", () => {
  it("uses RCLNT for ACDOCA instead of the MANDT the catalog records", () => {
    const acdoca = rel({
      source_table_name: "ACDOCA",
      target_table_name: "BKPF",
      source_fields: ["MANDT", "RBUKRS", "BELNR", "GJAHR"],
      target_fields: ["MANDT", "BUKRS", "BELNR", "GJAHR"],
      cardinality: "N:1",
    });
    const s = orientJoin(acdoca, "ACDOCA", "BKPF");
    expect(s.join_condition).toBe(
      "ACDOCA.RCLNT = BKPF.MANDT AND ACDOCA.RBUKRS = BKPF.BUKRS AND ACDOCA.BELNR = BKPF.BELNR AND ACDOCA.GJAHR = BKPF.GJAHR",
    );
    expect(s.join_fields).toBe("RCLNT=MANDT + RBUKRS=BUKRS + BELNR + GJAHR");
    // and when read from the other side
    expect(orientJoin(acdoca, "BKPF", "ACDOCA").join_condition).toMatch(/^BKPF\.MANDT = ACDOCA\.RCLNT AND /);
  });

  it("uses CLIENT for business partner and address tables", () => {
    const s = orientJoin(
      rel({ source_table_name: "KNA1", target_table_name: "ADRC", source_fields: ["ADRNR"], target_fields: ["ADDRNUMBER"] }),
      "KNA1",
      "ADRC",
    );
    expect(s.join_condition).toBe("KNA1.MANDT = ADRC.CLIENT AND KNA1.ADRNR = ADRC.ADDRNUMBER");
  });

  it("names the renamed column in the client note", () => {
    const note = mandtNote(["ACDOCA", "BKPF"]);
    expect(note).toMatch(/ACDOCA\.RCLNT = '<client>'/);
    expect(note).toMatch(/ACDOCA\.RCLNT \(not MANDT\)/);
    expect(mandtNote(["EKKO", "EKPO"])).not.toMatch(/not MANDT/);
  });
});

describe("notes", () => {
  it("warns about language on text tables and LEFT JOIN filters", () => {
    const notes = joinNotes(orientJoin(rel({ source_table_name: "MARA", target_table_name: "MAKT", relationship_type: "text" }), "MARA", "MAKT"));
    expect(notes.join(" ")).toMatch(/SPRAS/);
    expect(notes.join(" ")).toMatch(/ON clause/);
  });

  it("warns when a master table's key has a column the join doesn't cover", () => {
    const bsegSka1 = rel({
      source_table_name: "BSEG",
      target_table_name: "SKA1",
      relationship_type: "master_lookup",
      source_fields: ["HKONT"],
      target_fields: ["SAKNR"],
      cardinality: "N:1",
    });
    expect(joinNotes(orientJoin(bsegSka1, "BSEG", "SKA1")).join(" ")).toMatch(/SKA1\.KTOPL = '<chart>'/);
    // the same warning when the master table is the driving side
    expect(joinNotes(orientJoin(bsegSka1, "SKA1", "BSEG")).join(" ")).toMatch(/KTOPL/);

    const costCenter = joinNotes(
      orientJoin(rel({ source_table_name: "BSEG", target_table_name: "CSKS", relationship_type: "master_lookup", source_fields: ["KOSTL"], target_fields: ["KOSTL"] }), "BSEG", "CSKS"),
    ).join(" ");
    expect(costCenter).toMatch(/CSKS\.KOKRS/);
    expect(costCenter).toMatch(/time-dependent/);
  });

  it("stays quiet once the join covers that column", () => {
    const withChart = rel({
      source_table_name: "SKA1",
      target_table_name: "SKAT",
      relationship_type: "text",
      source_fields: ["KTOPL", "SAKNR"],
      target_fields: ["KTOPL", "SAKNR"],
    });
    expect(joinNotes(orientJoin(withChart, "SKA1", "SKAT")).join(" ")).not.toMatch(/keyed by chart of accounts/);
  });

  it("explains MANDT for client-dependent chains", () => {
    expect(mandtNote(["EKKO", "EKPO"])).toMatch(/EKKO\.MANDT = '<client>'/);
    expect(mandtNote(["DD02L"])).toMatch(/cross-client/);
  });
});
