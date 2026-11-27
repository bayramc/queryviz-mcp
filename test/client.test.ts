import { describe, expect, it } from "vitest";
import { QueryVizApiError, QueryVizClient } from "../src/client.js";
import { makeClient } from "./helpers.js";

describe("QueryVizClient", () => {
  it("sends MCP source, user agent, and API key headers", async () => {
    const { client, calls } = makeClient({ "GET /search": { body: { ok: 1 } } }, { apiKey: "qv_test" });
    await client.get("/search", { q: "ekko", module: undefined, limit: 5 });
    const call = calls[0]!;
    expect(call.headers["X-QV-Source"]).toBe("mcp");
    expect(call.headers["X-API-Key"]).toBe("qv_test");
    expect(call.headers["User-Agent"]).toMatch(/^queryviz-mcp\//);
    expect(call.url.searchParams.get("q")).toBe("ekko");
    expect(call.url.searchParams.has("module")).toBe(false);
  });

  it("omits the API key header when anonymous", async () => {
    const { client, calls } = makeClient({ "GET /x": { body: {} } });
    await client.get("/x");
    expect(calls[0]!.headers["X-API-Key"]).toBeUndefined();
  });

  it("retries once on 5xx and then succeeds", async () => {
    let n = 0;
    const { client, calls } = makeClient({
      "GET /x": () => (n++ === 0 ? { status: 503, body: { detail: "down" } } : { body: { fine: true } }),
    });
    await expect(client.get("/x")).resolves.toEqual({ fine: true });
    expect(calls).toHaveLength(2);
  });

  it("gives up after one retry on persistent 5xx", async () => {
    const { client, calls } = makeClient({ "GET /x": { status: 500, body: { detail: "boom" } } });
    await expect(client.get("/x")).rejects.toMatchObject({ kind: "http", status: 500 });
    expect(calls).toHaveLength(2);
  });

  it("does not retry 4xx and surfaces the backend detail", async () => {
    const { client, calls } = makeClient({ "GET /x": { status: 404, body: { detail: "Table ZZZ not found" } } });
    await expect(client.get("/x")).rejects.toMatchObject({ status: 404, detail: "Table ZZZ not found" });
    expect(calls).toHaveLength(1);
  });

  it("parses Retry-After on 429", async () => {
    const { client } = makeClient({ "GET /x": { status: 429, body: { detail: "slow down" }, headers: { "retry-after": "30" } } });
    await expect(client.get("/x")).rejects.toMatchObject({ status: 429, retryAfter: 30 });
  });

  it("flattens FastAPI validation errors", async () => {
    const { client } = makeClient({
      "GET /x": { status: 422, body: { detail: [{ loc: ["path", "table_name"], msg: "String should match pattern" }] } },
    });
    await expect(client.get("/x")).rejects.toMatchObject({ detail: "table_name: String should match pattern" });
  });

  it("retries a network failure once, then reports it", async () => {
    const { client, calls } = makeClient({ "GET /x": () => new TypeError("fetch failed") });
    const err = await client.get("/x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(QueryVizApiError);
    expect(err).toMatchObject({ kind: "network" });
    expect(calls).toHaveLength(2);
  });

  it("times out slow requests without retrying", async () => {
    let calls = 0;
    const slow = ((_: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        calls++;
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      })) as typeof fetch;
    const client = new QueryVizClient({ baseUrl: "https://api.test/api", fetchImpl: slow, timeoutMs: 20, retryDelayMs: 1 });
    await expect(client.get("/x")).rejects.toMatchObject({ kind: "timeout" });
    expect(calls).toBe(1);
  });

  it("caches the template list but not failures", async () => {
    let n = 0;
    const { client, calls } = makeClient({
      "GET /templates": () => (n++ === 0 ? { status: 400, body: { detail: "nope" } } : { body: [{ slug: "a" }] }),
    });
    await expect(client.listTemplates()).rejects.toBeTruthy();
    await expect(client.listTemplates()).resolves.toEqual([{ slug: "a" }]);
    await client.listTemplates();
    expect(calls).toHaveLength(2);
  });
});
