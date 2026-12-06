/**
 * Status page facts, read from the server environment. Presence only: no key, code or URL value ever leaves
 * this function. No network and no model calls, so /status costs nothing and can be checked any time.
 */
import { billingEnabled } from "./billing/accessCode";
import { byokFlagOn } from "./csp";
import { EXAMPLES } from "./examples";
import { planEngine } from "./metaCredits";

export type StatusLevel = "ok" | "off" | "warn";

export interface StatusRow {
  name: string;
  level: StatusLevel;
  detail: string;
}

export interface SiteStatus {
  /** Short commit of this build, or null for a local build. */
  commit: string | null;
  /** Deployment environment name ("production", "preview", or "local"). */
  environment: string;
  planEngine: string;
  rows: StatusRow[];
  /** Hardening that is always on in this build (static facts from the code, kept next to the code they describe). */
  safeguards: string[];
}

type Env = Record<string, string | undefined>;

const has = (env: Env, ...names: string[]) => names.some((n) => Boolean(env[n]?.trim()));

export function siteStatus(env: Env): SiteStatus {
  const provider = env.PLAN_PROVIDER?.trim().toLowerCase() === "meta" ? "meta" : "baseten";
  const engine = planEngine(provider);
  const metaKey = has(env, "MODEL_API_KEY", "META_API_KEY");
  const basetenKey = has(env, "BASETEN_API_KEY");
  const gate = has(env, "SIGHTWORK_TEST_CODE");
  const paid = billingEnabled(env.SIGHTWORK_BILLING);
  const ownKey = byokFlagOn(env.NEXT_PUBLIC_SIGHTWORK_BYOK);
  const planReady = provider === "baseten" ? basetenKey : metaKey;
  const real = EXAMPLES.filter((e) => e.kind === "real").length;

  const rows: StatusRow[] = [
    { name: "Site and example plans", level: "ok", detail: `${EXAMPLES.length} example plans built in (${real} real run), no keys needed` },
    realRunsRow(paid, ownKey, gate),
    {
      name: `Plan engine: ${engine.model}`,
      level: planReady ? "ok" : "warn",
      detail: planReady ? `${engine.host}, configured` : `${engine.host}, not configured on this server`,
    },
    {
      name: "Meta Model API: Muse Voice Transcribe, SAM 3.1, Muse Image",
      level: metaKey ? "ok" : "warn",
      detail: metaKey ? "Configured. Optional steps skip cleanly if a model is briefly unavailable" : "Not configured on this server",
    },
  ];

  return {
    commit: env.VERCEL_GIT_COMMIT_SHA?.trim().slice(0, 7) || null,
    environment: env.VERCEL_ENV?.trim() || "local",
    planEngine: `${engine.model} (${engine.host})`,
    rows,
    safeguards: [
      paid
        ? "Every plan run on this server needs a paid access code, checked for its signature and its Stripe status before any call; other API requests need the tester code, compared in constant time, fail closed"
        : "Tester-code gate on every API request, compared in constant time, fail closed",
      "Plan model retries brief gateway errors (502, 503, 504) up to 3 times with backoff; a failed call spends nothing",
      "Meta model_not_found blips get a short backoff and retry",
      "Outlines, counts and the after picture are optional: if one fails, the plan still finishes and says what was skipped",
      "Per-run spend cap enforced before every model call",
      "Size caps on frames and audio checked on the device and again on the server, before any call",
      "A reviewer pass checks every problem against its proof photo and never edits the plan",
      "One log line per allowed real run for the spend tally",
    ],
  };
}

/**
 * Who can start a real run. With paid plans on (SIGHTWORK_BILLING=on) the tester code no longer opens one
 * (src/proxy.ts): a run needs a paid access code, or the visitor's own Meta API key when own-key mode is on.
 */
function realRunsRow(paid: boolean, ownKey: boolean, gate: boolean): StatusRow {
  if (paid)
    return {
      name: "Real runs",
      level: "ok",
      detail: ownKey ? "On: each run needs a paid access code or your own Meta API key" : "On: each run needs a paid access code",
    };
  if (gate) return { name: "Real runs", level: "ok", detail: ownKey ? "On for testers (tester code) and with your own Meta API key" : "On for testers: each run needs a tester code" };
  if (ownKey) return { name: "Real runs", level: "ok", detail: "On with your own Meta API key only; runs on this server are switched off" };
  return { name: "Real runs", level: "off", detail: "Switched off on this server (no tester code set), so nothing can spend credits" };
}
