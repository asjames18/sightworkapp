// Shared server-side state for limits and paid-run credits. Server only.
//
// A small Redis-compatible REST store (for example Upstash Redis from the Vercel Marketplace).
// Only random run ids, counters and Stripe customer ids are kept here. No visitor ids, cookies,
// names, emails, videos or plans are stored.

export type StateStore = { url: string; token: string };

export type StateFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export type StateCtx = {
  env?: Record<string, string | undefined>;
  fetchImpl?: StateFetch;
  timeoutMs?: number;
};

/** The shared store's address and token, or null when it is not configured. */
export function stateStore(env: Record<string, string | undefined> = process.env): StateStore | null {
  const url = env.SIGHTWORK_STATE_URL?.trim().replace(/\/+$/, "") ?? "";
  const token = env.SIGHTWORK_STATE_TOKEN?.trim() ?? "";
  if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(url)) return null;
  if (!/^[A-Za-z0-9._~:=+-]{20,600}$/.test(token)) return null;
  return { url, token };
}

/**
 * Runs one Redis command through the REST API. Throws on transport, HTTP, or command errors so
 * callers can pause instead of silently running without protection.
 */
export async function stateCommand(
  store: StateStore,
  command: Array<string | number>,
  ctx: StateCtx = {},
): Promise<unknown> {
  const f = ctx.fetchImpl ?? (fetch as unknown as StateFetch);
  const res = await f(store.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${store.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(ctx.timeoutMs ?? 2500),
  });
  if (!res.ok) throw new Error(`state store answered ${res.status}`);
  const body = (await res.json()) as { result?: unknown; error?: unknown } | null;
  if (!body || typeof body !== "object") throw new Error("state store returned an invalid response");
  if ("error" in body && body.error) throw new Error("state store refused the command");
  return body.result;
}
