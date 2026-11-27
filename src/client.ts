import { REQUEST_TIMEOUT_MS, RETRY_DELAY_MS, VERSION } from "./config.js";
import type { TemplateSummary } from "./types.js";

export type ApiErrorKind = "http" | "timeout" | "network";

export class QueryVizApiError extends Error {
  constructor(
    readonly kind: ApiErrorKind,
    message: string,
    readonly status?: number,
    /** The backend's `detail` string, when it sent one. */
    readonly detail?: string,
    /** Seconds, from the Retry-After header on a 429. */
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = "QueryVizApiError";
  }
}

export interface ClientOptions {
  baseUrl: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retryDelayMs?: number;
  /** How long the template list is cached in memory. */
  templateCacheMs?: number;
}

type Query = Record<string, string | number | undefined>;

/**
 * Thin wrapper over fetch() for the QueryViz API.
 * - 15s timeout per attempt
 * - one retry after 2s on 5xx or a network failure; never on 4xx or timeout
 * - errors surface as QueryVizApiError carrying the backend's `detail`
 */
export class QueryVizClient {
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly retryDelayMs: number;
  private readonly templateCacheMs: number;
  private templateCache?: { at: number; data: Promise<TemplateSummary[]> };

  constructor(opts: ClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.apiKey = opts.apiKey;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? REQUEST_TIMEOUT_MS;
    this.retryDelayMs = opts.retryDelayMs ?? RETRY_DELAY_MS;
    this.templateCacheMs = opts.templateCacheMs ?? 10 * 60_000;
  }

  get hasApiKey(): boolean {
    return Boolean(this.apiKey);
  }

  get<T>(path: string, query?: Query, signal?: AbortSignal): Promise<T> {
    return this.request<T>("GET", path, { query, signal });
  }

  post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    return this.request<T>("POST", path, { body, signal });
  }

  /** Template list, cached in memory (it changes rarely and several tools need it). */
  listTemplates(signal?: AbortSignal): Promise<TemplateSummary[]> {
    const now = Date.now();
    if (this.templateCache && now - this.templateCache.at < this.templateCacheMs) {
      return this.templateCache.data;
    }
    const data = this.get<TemplateSummary[]>("/templates", { limit: 100 }, signal);
    this.templateCache = { at: now, data };
    // Don't cache failures.
    data.catch(() => {
      if (this.templateCache?.data === data) this.templateCache = undefined;
    });
    return data;
  }

  private buildUrl(path: string, query?: Query): string {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    }
    return url.toString();
  }

  private async request<T>(
    method: "GET" | "POST",
    path: string,
    opts: { query?: Query; body?: unknown; signal?: AbortSignal },
  ): Promise<T> {
    const url = this.buildUrl(path, opts.query);
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": `queryviz-mcp/${VERSION}`,
      "X-QV-Source": "mcp",
    };
    if (this.apiKey) headers["X-API-Key"] = this.apiKey;
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";

    for (let attempt = 0; ; attempt++) {
      const canRetry = attempt === 0;
      const timeout = AbortSignal.timeout(this.timeoutMs);
      const signal = opts.signal ? anySignal(opts.signal, timeout) : timeout;

      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          method,
          headers,
          body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
          signal,
        });
      } catch (err) {
        if (opts.signal?.aborted) throw err; // client cancelled: propagate as-is
        if (timeout.aborted) {
          throw new QueryVizApiError(
            "timeout",
            "Request timed out. The QueryViz API may be under high load — try again in a moment.",
          );
        }
        if (canRetry) {
          await sleep(this.retryDelayMs, opts.signal);
          continue;
        }
        throw new QueryVizApiError(
          "network",
          "Cannot reach the QueryViz API. Check your internet connection (or QUERYVIZ_API_URL if you set it).",
        );
      }

      if (res.ok) return (await res.json()) as T;

      if (res.status >= 500 && canRetry) {
        await res.body?.cancel().catch(() => {});
        await sleep(this.retryDelayMs, opts.signal);
        continue;
      }
      throw await toHttpError(res);
    }
  }
}

async function toHttpError(res: Response): Promise<QueryVizApiError> {
  let detail: string | undefined;
  try {
    const body = (await res.json()) as { detail?: unknown };
    if (typeof body.detail === "string") detail = body.detail;
    else if (Array.isArray(body.detail)) {
      // FastAPI validation errors: [{loc, msg, ...}]
      detail = body.detail
        .map((d: { loc?: unknown[]; msg?: string }) =>
          [Array.isArray(d.loc) ? d.loc.slice(1).join(".") : "", d.msg].filter(Boolean).join(": "),
        )
        .join("; ");
    }
  } catch {
    // non-JSON body
  }
  const retryAfterRaw = res.headers.get("retry-after");
  const retryAfter = retryAfterRaw && /^\d+$/.test(retryAfterRaw) ? Number(retryAfterRaw) : undefined;
  return new QueryVizApiError(
    "http",
    detail ?? `QueryViz API returned HTTP ${res.status}`,
    res.status,
    detail,
    retryAfter,
  );
}

/** AbortSignal.any() with a fallback for Node < 20.3. */
function anySignal(a: AbortSignal, b: AbortSignal): AbortSignal {
  if (typeof AbortSignal.any === "function") return AbortSignal.any([a, b]);
  const ctrl = new AbortController();
  for (const s of [a, b]) {
    if (s.aborted) {
      ctrl.abort(s.reason);
      break;
    }
    s.addEventListener("abort", () => ctrl.abort(s.reason), { once: true });
  }
  return ctrl.signal;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}
