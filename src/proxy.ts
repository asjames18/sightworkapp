import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { billingEnabled, MAX_ACCESS_CODE_LENGTH } from "./lib/billing/accessCode";
import { RUN_ID_HEADER, validRunId } from "./lib/ops/runId";

/**
 * Tester-code gate for real runs. Every /api/** request (today: POST /api/plan, which spends Meta and
 * Baseten credits) must carry the x-sightwork-test-code header matching SIGHTWORK_TEST_CODE.
 * Fail closed: with no SIGHTWORK_TEST_CODE set on the server, every API request gets 401.
 * The demo (mock) runner never calls the API, so the public site is unaffected.
 */
const HEADER = "x-sightwork-test-code";

function matches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Paid-plan routes (checkout and the like) spend no model credits and switch themselves off unless billing is on. */
const BILLING_ROUTE = /^\/api\/billing\/[a-z-]{1,40}$/;

/** The anonymous usage counter and its report (src/lib/usage) spend no model credits and check their own input. */
const USAGE_ROUTE = /^\/api\/usage(\/report)?$/;

const ACCESS_HEADER = "x-sightwork-access-code";

/** Routes that check an access code themselves (signature and Stripe status) before reading the body. */
const PAID_PATHS = new Set(["/api/plan", "/api/transcribe"]);

/**
 * A paid-plan run carries an access code instead of the tester code. The plan and transcribe routes check the
 * code's signature and its Stripe status before reading the body, so the proxy only lets it
 * through when billing is on; with billing off, codes mean nothing and the tester gate applies.
 */
function paidRun(request: NextRequest): boolean {
  if (!billingEnabled(process.env.SIGHTWORK_BILLING)) return false;
  if (request.method !== "POST" || !PAID_PATHS.has(request.nextUrl.pathname)) return false;
  const code = request.headers.get(ACCESS_HEADER)?.trim() ?? "";
  return code.startsWith("sw1.") && code.length <= MAX_ACCESS_CODE_LENGTH;
}

/**
 * With billing on, plan runs are paid: a POST to /api/plan or /api/transcribe needs a paid access code
 * (checked by the route) and the tester code no longer opens one. Own-key runs go straight from the browser
 * to Meta and never reach these routes. With billing off, the tester gate below applies as before.
 */
function paidPathWithoutCode(request: NextRequest): boolean {
  return (
    billingEnabled(process.env.SIGHTWORK_BILLING) &&
    request.method === "POST" &&
    PAID_PATHS.has(request.nextUrl.pathname)
  );
}

export function proxy(request: NextRequest) {
  if (BILLING_ROUTE.test(request.nextUrl.pathname)) return NextResponse.next();
  if (USAGE_ROUTE.test(request.nextUrl.pathname)) return NextResponse.next();
  if (paidRun(request)) {
    const runId = request.headers.get(RUN_ID_HEADER);
    console.log(
      JSON.stringify({
        event: "sightwork_paid_run",
        path: request.nextUrl.pathname,
        at: new Date().toISOString(),
        ...(validRunId(runId) ? { runId } : {}),
      }),
    );
    return NextResponse.next();
  }
  if (paidPathWithoutCode(request)) {
    return NextResponse.json(
      { error: "Plan runs need a paid access code. See /pricing, or use your own key." },
      { status: 402, headers: { "Cache-Control": "no-store" } },
    );
  }
  const expected = process.env.SIGHTWORK_TEST_CODE?.trim() ?? "";
  const given = request.headers.get(HEADER)?.trim() ?? "";
  if (!expected || !given || !matches(given, expected)) {
    return NextResponse.json(
      {
        error: expected
          ? "Real runs need a valid tester code."
          : "Real runs are switched off on this server.",
      },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }
  // One line per allowed real run in the server log (Vercel runtime logs), for the spend tally.
  if (request.method === "POST") {
    console.log(
      JSON.stringify({
        event: "sightwork_real_run",
        path: request.nextUrl.pathname,
        at: new Date().toISOString(),
      }),
    );
  }
  return NextResponse.next();
}

export const config = { matcher: "/api/:path*" };
