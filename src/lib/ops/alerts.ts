// Optional operator alerts. Server only.
//
// Set SIGHTWORK_ALERT_WEBHOOK_URL to an https webhook (for example a Slack incoming webhook or a
// small automation endpoint). The body carries a plain "text" line for chat receivers plus the
// structured fields. Only operational data is sent: event, route, random run id, failing step,
// model cost, paid-plan kind, and a short reason. Never codes, keys, emails, videos or plans.

export type OperatorAlert = {
  event: string;
  route?: "plan" | "transcribe";
  runId?: string;
  step?: string;
  costUsd?: number;
  paid?: "pack" | "sub";
  action?: string;
  reason?: string;
};

export type AlertCtx = {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export function alertWebhook(env: Record<string, string | undefined> = process.env): string | null {
  const url = env.SIGHTWORK_ALERT_WEBHOOK_URL?.trim() ?? "";
  if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[^\s]*)?$/i.test(url)) return null;
  return url;
}

/** Sends one alert. Never throws and never blocks a user response for more than a short timeout. */
export async function notifyOperator(alert: OperatorAlert, ctx: AlertCtx = {}): Promise<boolean> {
  const env = ctx.env ?? process.env;
  const url = alertWebhook(env);
  if (!url) return false;
  const details = Object.entries(alert)
    .filter(([k, v]) => k !== "event" && v !== undefined && v !== "")
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(" ");
  const body = {
    text: `SightWork alert: ${alert.event}${details ? ` (${details})` : ""}`,
    ...alert,
    at: new Date().toISOString(),
  };
  try {
    const f = ctx.fetchImpl ?? fetch;
    const res = await f(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ctx.timeoutMs ?? 2000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
