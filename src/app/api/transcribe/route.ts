/**
 * POST /api/transcribe: one narration WAV in, one transcript out.
 *
 * Option (b) for the Vercel 4.5 MB body cap (2026-10-29
 * 9:50 PM review): the browser calls this route first with the narration
 * alone, then sends the plan request carrying the transcript instead
 * of the WAV, so a 45-60 s narrated take no longer has to fit frames
 * plus audio inside one 4.5 MB plan request. The transcribe request
 * itself still carries the WAV, so it is still under the same
 * platform cap: 16 kHz mono WAV is ~32 KB/s raw, ~43 KB/s once
 * base64-encoded, so ~110 s of narration fits per request.
 * Narration over 80 s arrives as several requests of at most 80 s
 * each (cut at quiet points by the browser, one retry per piece),
 * so each request stays well under that limit; joining and
 * time-shifting stay client-only.
 *
 * Request (JSON): { audioWavBase64?: string, spaceType?: string } —
 * the same fields as TranscribeInput in src/lib/pipeline/transcribe.ts.
 * Omit audioWavBase64 (or send "") for no narration: no call is made
 * and the response is the empty transcript, without needing a key.
 * Response (JSON): the TranscribeOutput shape plus `costUsd` — this
 * request's tracker total in USD, so a split run's transcribe spend is
 * visible to the caller instead of living only in the server log (the
 * plan total counts only its own request's tracker, so a future client
 * change can carry this into the plan request). The empty-narration
 * response carries costUsd: 0. One "[t] text" line per turn.
 * Errors are JSON { error } with a plain message; the detail rides
 * on the server log only, like the plan route's failed lines.
 *
 * Wiring mirrors the plan route's transcribe deps (Meta ASR caller,
 * per-request usage tracker enforcing the $10 spike cap in code).
 * Like the plan route, this route logs a per-model usage summary on
 * done and on failure: a split run's transcribe call is a separate
 * request from the plan request, so without this line its cost would
 * be invisible to spike tracking and a double transcribe (browser
 * call + plan re-transcribe) would not show up in the server log.
 * The plan route does not pass a cleanup prompt, so neither does
 * this route: raw turns are returned as-is. No call happens on
 * import, and the key is read from process.env only by the caller.
 *
 * Body cap: the route rejects bodies over MAX_TRANSCRIBE_BODY_BYTES
 * with a 413 before JSON.parse, mirroring the plan route's 10 MB cap.
 * The cap covers the largest audio the transcribe step accepts
 * (32 MB decoded, src/lib/pipeline/transcribe.ts) once base64-encoded,
 * plus JSON framing, so it rejects only bodies the step would reject
 * anyway — no valid request changes.
 *
 * Access-code entitlement (2026-11-13): the same gate as POST
 * /api/plan, at the top of POST before the body is read, so a paid
 * run's split transcribe call is not stuck behind the tester-code
 * gate on long narration. No pack tally here.
 */

import { checkEntitlement } from "../../../lib/billing/entitlement";
import { createAsrTranscribeCaller } from "../../../lib/meta/transcribe";
import {
  runTranscribe,
  validateTranscribeInput,
} from "../../../lib/pipeline/transcribe";
import { createUsageTracker } from "../../../lib/pipeline/usage";
import {
  RATE_LIMIT_REQUESTS,
  RATE_LIMIT_WINDOW_MS,
  clientIp,
  createRateLimiter,
} from "../../../lib/pipeline/rateLimit";
import { checkPaidRateLimit } from "../../../lib/pipeline/sharedRateLimit";
import { RUN_ID_HEADER, validRunId } from "../../../lib/ops/runId";
import { notifyOperator } from "../../../lib/ops/alerts";

export const runtime = "nodejs";

// Explicit Vercel function duration: 300 s is the Hobby maximum and
// the Pro default, so this states the platform limit rather than
// raising it. A transcribe call is seconds, not minutes; time is not
// the binding limit on a hosted run, the 4.5 MB request-body cap is.
export const maxDuration = 300;

export const dynamic = "force-dynamic";

/**
 * Per-IP brake for paid transcribe runs (2026-10-30): 30 spending
 * requests per IP per 10 minutes, separate bucket from /api/plan.
 * The check runs after validation and after the free empty-audio
 * return, so only a request that would spend money counts.
 * Per-instance memory: see rateLimit.ts.
 */
const transcribeRateLimiter = createRateLimiter(
  RATE_LIMIT_REQUESTS,
  RATE_LIMIT_WINDOW_MS,
);

/**
 * Largest transcribe request body the route parses: base64 of the
 * 32 MB audio the transcribe step accepts, plus JSON framing.
 * 32 MB decoded encodes to ~44.74 MB; 46 MB leaves room for the
 * field names and spaceType while still rejecting, before JSON.parse,
 * any body the step would reject for size anyway.
 */
export const MAX_TRANSCRIBE_BODY_BYTES = 46 * 1024 * 1024;

/** True when the raw request body is over MAX_TRANSCRIBE_BODY_BYTES. */
export function transcribeBodyTooLarge(bodyText: string): boolean {
  return new TextEncoder().encode(bodyText).length > MAX_TRANSCRIBE_BODY_BYTES;
}

const JSON_HEADERS = { "Content-Type": "application/json" };

function errorResponse(message: string, status: number, extra?: Record<string, unknown>): Response {
  return new Response(JSON.stringify({ error: message, ...extra }), {
    status,
    headers: JSON_HEADERS,
  });
}

/**
 * True when the error is a client abort (same shape as POST /api/plan's
 * helper): the request signal aborted, so the in-flight ASR fetch
 * rejected with an AbortError — named, not a wrapped error, because
 * neither the ASR caller nor runTranscribe wraps a fetch rejection.
 */
function isAbort(err: unknown): boolean {
  return (
    (err instanceof Error && err.name === "AbortError") ||
    (typeof err === "object" &&
      err !== null &&
      (err as { name?: unknown }).name === "AbortError")
  );
}

/**
 * True when the request declares a JSON body (2026-11-16, security
 * pass #7): the media type before any ";..." parameter, lower-cased,
 * must be application/json. A missing header — or undici's
 * text/plain default for a bare string body — is not JSON.
 */
function isJsonContentType(req: Request): boolean {
  const raw = req.headers.get("content-type");
  if (!raw) return false;
  return raw.split(";")[0].trim().toLowerCase() === "application/json";
}

export async function POST(req: Request): Promise<Response> {
  // Access-code entitlement (2026-11-13): the same gate as POST
  // /api/plan, at the top, so a paid run's split transcribe call is
  // not stuck behind the tester-code gate on long narration. No pack
  // tally here — the plan run records the use. When billing is off
  // the check is a no-op and the request proceeds exactly as before.
  // Note: the gate runs before the empty-audio return too, so a dead
  // code fails fast even on a no-narration request.
  const accessCode = req.headers.get("x-sightwork-access-code");
  const headerRunId = req.headers.get(RUN_ID_HEADER);
  const runId = validRunId(headerRunId) ? headerRunId : undefined;
  let paidKind: "pack" | "sub" | undefined;
  if (accessCode) {
    const entitlement = await checkEntitlement(accessCode);
    if (entitlement.allowed) paidKind = entitlement.kind;
    if (!entitlement.allowed && entitlement.reason !== "off") {
      // A denied code leaves a server-log trace (reason only, never the
      // code): a tampered code, an exhausted pack, or a Stripe outage
      // is otherwise invisible — the 402/503 alone says nothing about
      // how often paid runs are refused. Same JSON-event shape as the
      // plan route's pack-use log.
      console.log(
        JSON.stringify({ event: "sightwork_entitlement_denied", reason: entitlement.reason, ...(runId ? { runId } : {}) }),
      );
      return errorResponse(
        entitlement.reason === "unavailable"
          ? "We can't check your plan right now. Try again shortly."
          : "That access code isn't active.",
        entitlement.reason === "unavailable" ? 503 : 402,
        // The client maps reason "used-up" to the pack-used-up text on
        // screen (2026-11-13); any other 402 keeps the inactive-code text.
        entitlement.reason === "used-up" ? { reason: "used-up" } : undefined,
      );
    }
  }
  let bodyText: string;
  // Content-Type check (2026-11-16, security pass #7): the route
  // only accepts JSON bodies, so a request that does not declare
  // application/json is refused with 415 before the body is read —
  // a bare string body arrives as text/plain (undici's default) and
  // would otherwise be parsed as JSON anyway. The real browser
  // client sends application/json on both calls, so no valid request
  // changes. Same countable JSON-event shape as the other refusal
  // logs; route only, never the body.
  if (!isJsonContentType(req)) {
    console.log(JSON.stringify({ event: "sightwork_wrong_content_type", route: "transcribe" }));
    return errorResponse("transcribe request must use Content-Type application/json", 415);
  }
  try {
    bodyText = await req.text();
  } catch {
    // An unreadable body leaves a server-log trace, like the
    // entitlement denials, the rate-limit refusals and the
    // body-too-large refusals (2026-11-13): without it a client
    // posting garbage is refused with no trace at all. Same
    // JSON-event shape; route only, never the body.
    console.log(JSON.stringify({ event: "sightwork_unreadable_body", route: "transcribe" }));
    return errorResponse("could not read transcribe request body", 400);
  }

  // Reject an oversize body before JSON.parse: a body over the cap
  // cannot be a valid request (the step caps audio at 32 MB decoded),
  // so the 413 changes no valid request, it just fails fast.
  if (transcribeBodyTooLarge(bodyText)) {
    // A refused request leaves a server-log trace, like the
    // entitlement denials and the rate-limit refusals (2026-11-13):
    // an oversize body is otherwise invisible except in the client.
    // Same JSON-event shape; bytes only, never the body.
    console.log(
      JSON.stringify({
        event: "sightwork_body_too_large",
        route: "transcribe",
        bytes: new TextEncoder().encode(bodyText).length,
      }),
    );
    return errorResponse("transcribe request body too large", 413);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    // Same unreadable-body trace as the read failure above: a body
    // that is not JSON is refused with a 400 and no trace.
    console.log(JSON.stringify({ event: "sightwork_unreadable_body", route: "transcribe" }));
    return errorResponse("could not read transcribe request", 400);
  }

  try {
    validateTranscribeInput(parsed as { audioWavBase64?: string; spaceType?: string });
  } catch (err) {
    // Same JSON-event trace as the plan route's invalid request
    // (2026-11-13): validation was the last refusal path whose only
    // trace was a plain-text console.error instead of a countable
    // event. Route only, never the request content. The
    // console.error detail stays for diagnosis.
    console.log(JSON.stringify({ event: "sightwork_invalid_request", route: "transcribe" }));
    console.error(`transcribe route: invalid request: ${err instanceof Error ? err.message : String(err)}`);
    return errorResponse("That transcribe request was incomplete. Try again.", 400);
  }
  const input = parsed as { audioWavBase64?: string; spaceType?: string };

  // No narration means no call and no key needed: a keyless deploy
  // answers the empty transcript instead of failing on caller setup.
  if (!input.audioWavBase64) {
    return new Response(JSON.stringify({ transcript: null, transcriptTurns: [], costUsd: 0 }), {
      headers: JSON_HEADERS,
    });
  }

  // Tracker lives outside the try so a failed run still logs its
  // partial usage (including zero calls on a wiring failure, which
  // proves the failure spent nothing) — same pattern as the plan
  // route's failed-run line.
  // Rate limit after validation and after the free empty-audio return:
  // only a request that would spend money counts against the bucket.
  const transcribeLimit = await checkPaidRateLimit(
    transcribeRateLimiter,
    `transcribe:${clientIp(req)}`,
    RATE_LIMIT_REQUESTS,
    RATE_LIMIT_WINDOW_MS,
  );
  if (!transcribeLimit.allowed) {
    // Same server-log trace as the plan route's 429: a refused
    // request is otherwise invisible except in the client.
    console.log(
      JSON.stringify({
        event: "sightwork_rate_limited",
        route: "transcribe",
        retryAfterSec: transcribeLimit.retryAfterSec,
        ...(runId ? { runId } : {}),
        ...(transcribeLimit.unavailable ? { storeUnavailable: true } : {}),
      }),
    );
    if (transcribeLimit.unavailable) {
      await notifyOperator({ event: "rate_store_unavailable", route: "transcribe", runId, reason: "unavailable" });
      return new Response(
        JSON.stringify({ error: "We can't check requests right now. Try again shortly." }),
        {
          status: 503,
          headers: { ...JSON_HEADERS, "Retry-After": String(transcribeLimit.retryAfterSec) },
        },
      );
    }
    return new Response(
      JSON.stringify({ error: "Too many transcribe requests. Try again shortly." }),
      {
        status: 429,
        headers: {
          ...JSON_HEADERS,
          "Retry-After": String(transcribeLimit.retryAfterSec),
        },
      },
    );
  }

  const tracker = createUsageTracker();
  try {
    const out = await runTranscribe(input, {
      callTranscribe: createAsrTranscribeCaller(),
      tracker,
      // A stopped split run stops its in-flight ASR call instead of
      // billing it to completion: the plan route already hands its
      // request signal to runPlan's transcribe deps (2026-11-01),
      // but this standalone route never passed one, so a client
      // that went away still paid for the whole ASR call.
      signal: req.signal,
    });
    // A finished transcribe leaves a countable server-log trace
    // (2026-11-14): the done line below is plain text, so a run
    // that ships a transcript is otherwise invisible to a log
    // counter — refusals and failures all have JSON events now, and
    // a completion is the last terminal outcome without one. Same
    // JSON-event shape; cost is the spike total.
    console.log(
      JSON.stringify({
        event: "sightwork_run_succeeded",
        route: "transcribe",
        costUsd: tracker.totals().spikeTotalUsd,
        ...(runId ? { runId, paid: paidKind } : {}),
      }),
    );
    console.log(
      `transcribe route: done, spike total $${tracker.totals().spikeTotalUsd}, ` +
        `${tracker.records().length} calls: ` +
        tracker
          .records()
          .map((r) => `${r.model}/${r.step} $${r.costUsd} ${r.latencyMs}ms`)
          .join(", ") +
        `; per-model ` +
        tracker
          .totalsByModel()
          .map((m) => `${m.model}: ${m.calls} calls $${m.totalUsd}`)
          .join(", "),
    );
    return new Response(
      JSON.stringify({ ...out, costUsd: tracker.totals().spikeTotalUsd }),
      { headers: JSON_HEADERS },
    );
  } catch (err) {
    console.error(
      `transcribe route: failed after ${tracker.records().length} calls, ` +
        `spike total $${tracker.totals().spikeTotalUsd}: ` +
        tracker
          .records()
          .map((r) => `${r.model}/${r.step} $${r.costUsd} ${r.latencyMs}ms`)
          .join(", ") +
        `; per-model ` +
        tracker
          .totalsByModel()
          .map((m) => `${m.model}: ${m.calls} calls $${m.totalUsd}`)
          .join(", "),
    );
    console.error(`transcribe route: ${err instanceof Error ? err.message : String(err)}`);
    // A failed transcribe leaves a countable server-log trace
    // (2026-11-13): the lines above are plain text, so a 500 is
    // otherwise invisible to a log counter. Same JSON-event shape as
    // the refusal logs; cost is the spike total (0 when nothing
    // billed). The event fires whenever the route answers a 500,
    // matching the plan route's failed-line event — except an abort:
    // the client went away, so an aborted run is not a failure and
    // logs no event, the same rule POST /api/plan applies (2026-11-14).
    // Without this a split transcribe aborted mid-flight counts as a
    // failed run in the log counter. The plain-text lines above stay
    // for diagnosis, and the 500 below is unchanged.
    if (!isAbort(err)) {
      const failedCostUsd = tracker.totals().spikeTotalUsd;
      console.log(
        JSON.stringify({
          event: "sightwork_run_failed",
          route: "transcribe",
          costUsd: failedCostUsd,
          ...(runId ? { runId, paid: paidKind } : {}),
        }),
      );
      if (paidKind) {
        const capHit = err instanceof Error && /spike cap/i.test(err.message);
        await notifyOperator({
          event: capHit ? "spend_cap_hit" : "paid_run_failed",
          route: "transcribe",
          runId,
          costUsd: failedCostUsd,
          paid: paidKind,
        });
      }
    }
    // Parity with the success path (and the 7:45 AM costUsd change):
    // a billed ASR failure is already recorded on the tracker by the
    // transcribe step's recordFailedCall, so the 500 carries the same
    // costUsd instead of leaving the split caller to find the spend
    // only in the server log. An unpriceable failure still reports
    // costUsd: 0, matching the empty-narration answer.
    return new Response(
      JSON.stringify({
        error: "We couldn't transcribe that narration. Try again.",
        costUsd: tracker.totals().spikeTotalUsd,
      }),
      { status: 500, headers: JSON_HEADERS },
    );
  }
}
