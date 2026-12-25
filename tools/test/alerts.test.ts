import { test } from "node:test";
import assert from "node:assert/strict";
import { alertWebhook, notifyOperator } from "@/lib/ops/alerts";
import { validRunId } from "@/lib/ops/runId";

const URL_ = "https://hooks.example.test/sightwork";
const RUN = "5b1f8db1-4a2a-4a2a-9e08-123456789abc";

test("alerts are off without a secure webhook URL", async () => {
  assert.equal(alertWebhook({}), null);
  assert.equal(alertWebhook({ SIGHTWORK_ALERT_WEBHOOK_URL: "http://hooks.example.test/x" }), null);
  assert.equal(alertWebhook({ SIGHTWORK_ALERT_WEBHOOK_URL: URL_ }), URL_);
  const never: typeof fetch = async () => {
    throw new Error("must not be called");
  };
  assert.equal(await notifyOperator({ event: "paid_run_failed" }, { env: {}, fetchImpl: never }), false);
});

test("an alert sends a plain text line and structured operational fields", async () => {
  let url = "";
  let body: Record<string, unknown> = {};
  const fake: typeof fetch = async (input, init) => {
    url = String(input);
    body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response("ok", { status: 200 });
  };
  const ok = await notifyOperator(
    { event: "paid_run_failed", route: "plan", runId: RUN, step: "planning", costUsd: 0.42, paid: "pack" },
    { env: { SIGHTWORK_ALERT_WEBHOOK_URL: URL_ }, fetchImpl: fake },
  );
  assert.equal(ok, true);
  assert.equal(url, URL_);
  assert.match(String(body.text), /SightWork alert: paid_run_failed/);
  assert.equal(body.event, "paid_run_failed");
  assert.equal(body.runId, RUN);
  assert.equal(body.paid, "pack");
  assert.equal(body.step, "planning");
  assert.equal(typeof body.at, "string");
});

test("a webhook failure or timeout never throws", async () => {
  const failing: typeof fetch = async () => new Response("no", { status: 503 });
  const offline: typeof fetch = async () => {
    throw new Error("offline");
  };
  assert.equal(await notifyOperator({ event: "pack_credit_error" }, { env: { SIGHTWORK_ALERT_WEBHOOK_URL: URL_ }, fetchImpl: failing }), false);
  assert.equal(await notifyOperator({ event: "pack_credit_error" }, { env: { SIGHTWORK_ALERT_WEBHOOK_URL: URL_ }, fetchImpl: offline }), false);
});

test("run ids accept UUIDs only", () => {
  assert.equal(validRunId(RUN), true);
  assert.equal(validRunId("not-a-run-id"), false);
  assert.equal(validRunId("5b1f8db1-4a2a-4a2a-9e08-123456789abz"), false);
  assert.equal(validRunId(null), false);
});
