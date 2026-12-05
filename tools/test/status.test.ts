/** /status facts: presence only, never a value; who can start a real run follows billing and own-key mode. No network. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { siteStatus } from "@/lib/status";

const SECRET = "very-secret-value-123";

test("fully configured production: every row ok, Muse Spark Open on Baseten by default", () => {
  const s = siteStatus({ SIGHTWORK_TEST_CODE: SECRET, BASETEN_API_KEY: SECRET, MODEL_API_KEY: SECRET, VERCEL_GIT_COMMIT_SHA: "abcdef1234567", VERCEL_ENV: "production" });
  assert.ok(s.rows.every((r) => r.level === "ok"));
  assert.equal(s.commit, "abcdef1");
  assert.equal(s.environment, "production");
  assert.match(s.planEngine, /^Muse Spark Open \(Meta open weights, on Baseten\)$/);
});

test("no value from the environment ever appears in the output", () => {
  const s = siteStatus({ SIGHTWORK_TEST_CODE: SECRET, BASETEN_API_KEY: SECRET, META_API_KEY: SECRET, META_API_BASE_URL: SECRET });
  assert.ok(!JSON.stringify(s).includes(SECRET));
});

test("no tester code: real runs off; missing keys are flagged, not hidden", () => {
  const s = siteStatus({});
  const by = Object.fromEntries(s.rows.map((r) => [r.name.split(":")[0], r.level]));
  assert.equal(by["Real runs"], "off");
  assert.equal(by["Plan engine"], "warn");
  assert.equal(by["Meta Model API"], "warn");
  assert.equal(s.commit, null);
  assert.equal(s.environment, "local");
});

test("PLAN_PROVIDER=meta checks the Meta key for the plan engine", () => {
  const s = siteStatus({ PLAN_PROVIDER: "meta", META_API_KEY: "x" });
  const engine = s.rows.find((r) => r.name.startsWith("Plan engine"))!;
  assert.equal(engine.name, "Plan engine: Muse Spark");
  assert.equal(engine.level, "ok");
});

const realRuns = (env: Record<string, string>) => siteStatus(env).rows.find((r) => r.name === "Real runs")!;

test("paid plans on: real runs need a paid access code, not the tester code", () => {
  const row = realRuns({ SIGHTWORK_BILLING: "on", SIGHTWORK_TEST_CODE: SECRET });
  assert.equal(row.level, "ok");
  assert.equal(row.detail, "On: each run needs a paid access code");
  assert.doesNotMatch(row.detail, /tester/);
});

test("paid plans and own-key mode on: either a paid access code or your own Meta API key", () => {
  const s = siteStatus({ SIGHTWORK_BILLING: "on", NEXT_PUBLIC_SIGHTWORK_BYOK: "on", SIGHTWORK_TEST_CODE: SECRET });
  assert.equal(s.rows.find((r) => r.name === "Real runs")!.detail, "On: each run needs a paid access code or your own Meta API key");
  assert.match(s.safeguards[0], /paid access code/);
});

test("paid plans off: the tester gate still describes real runs", () => {
  assert.equal(realRuns({ SIGHTWORK_TEST_CODE: SECRET }).detail, "On for testers: each run needs a tester code");
  assert.equal(realRuns({ SIGHTWORK_BILLING: "off", SIGHTWORK_TEST_CODE: SECRET }).detail, "On for testers: each run needs a tester code");
  assert.match(siteStatus({ SIGHTWORK_TEST_CODE: SECRET }).safeguards[0], /^Tester-code gate/);
});

test("own-key mode only, no tester code and no paid plans: on, with server runs off", () => {
  const row = realRuns({ NEXT_PUBLIC_SIGHTWORK_BYOK: "on" });
  assert.equal(row.level, "ok");
  assert.match(row.detail, /own Meta API key only/);
});
