import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { QueryVizClient } from "../src/client.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export function fixture<T = unknown>(name: string): T {
  return JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/${name}.json`, import.meta.url)), "utf8")) as T;
}

export type Route = (req: { method: string; url: URL; headers: Record<string, string>; body?: unknown }) =>
  | { status?: number; body?: unknown; headers?: Record<string, string> }
  | Error
  | undefined;

export interface FakeCall {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body?: unknown;
}

/** fetch() stand-in: routes keyed by "METHOD /path" (path relative to /api). */
export function fakeFetch(routes: Record<string, Route | { status?: number; body?: unknown; headers?: Record<string, string> }>) {
  const calls: FakeCall[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const headers = init?.headers as Record<string, string>;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const call = { method, url, headers, body };
    calls.push(call);
    const key = `${method} ${url.pathname.replace(/^\/api/, "")}`;
    const route = routes[key];
    const out = typeof route === "function" ? route(call) : route;
    if (out instanceof Error) throw out;
    if (!out) {
      return new Response(JSON.stringify({ detail: "Not Found" }), { status: 404 });
    }
    return new Response(JSON.stringify(out.body ?? {}), {
      status: out.status ?? 200,
      headers: { "content-type": "application/json", ...(out.headers ?? {}) },
    });
  }) as typeof fetch;
  return { impl, calls };
}

export function makeClient(routes: Parameters<typeof fakeFetch>[0], opts: { apiKey?: string } = {}) {
  const { impl, calls } = fakeFetch(routes);
  const client = new QueryVizClient({
    baseUrl: "https://api.test/api",
    apiKey: opts.apiKey,
    fetchImpl: impl,
    retryDelayMs: 1,
    timeoutMs: 200,
  });
  return { client, calls, deps: { client } };
}

export function text(result: CallToolResult): string {
  const first = result.content[0];
  if (!first || first.type !== "text") throw new Error("expected text content");
  return first.text;
}

export function json<T = Record<string, any>>(result: CallToolResult): T {
  if (result.isError) throw new Error(`tool returned error: ${text(result)}`);
  return JSON.parse(text(result)) as T;
}
