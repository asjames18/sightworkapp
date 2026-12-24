import { test } from "node:test";
import assert from "node:assert/strict";
import { createRateLimiter } from "@/lib/pipeline/rateLimit";
import { checkPaidRateLimit } from "@/lib/pipeline/sharedRateLimit";
import { stateStore, type StateFetch } from "@/lib/ops/stateStore";

const URL_ = "https://sw-state.example.upstash.io";
const TOKEN = "s".repeat(32);
const ENV = { SIGHTWORK_STATE_URL: URL_, SIGHTWORK_STATE_TOKEN: TOKEN };

test("without a shared store, the local per-instance brake is used", async () => {
  const local = createRateLimiter(2, 60_000);
  const never: StateFetch = async () => {
    throw new Error("the network must not be called");
  };
  assert.deepEqual(await checkPaidRateLimit(local, "plan:1.2.3.4", 2, 60_000, { env: {}, fetchImpl: never }), {
    allowed: true,
    retryAfterSec: 0,
  });
  assert.equal((await checkPaidRateLimit(local, "plan:1.2.3.4", 2, 60_000, { env: {}, fetchImpl: never })).allowed, true);
  assert.equal((await checkPaidRateLimit(local, "plan:1.2.3.4", 2, 60_000, { env: {}, fetchImpl: never })).allowed, false);
});

test("a configured shared store runs one atomic window command and reads the answer", async () => {
  const calls: Array<{ url: string; init: { method: string; headers: Record<string, string>; body: string } }> = [];
  const answers = [{ result: [1, 0] }, { result: [0, 42] }];
  const fake: StateFetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => answers.shift() };
  };
  assert.deepEqual(await checkPaidRateLimit(createRateLimiter(30, 600_000), "plan:1.2.3.4", 30, 600_000, { env: ENV, fetchImpl: fake }), {
    allowed: true,
    retryAfterSec: 0,
  });
  assert.deepEqual(await checkPaidRateLimit(createRateLimiter(30, 600_000), "plan:1.2.3.4", 30, 600_000, { env: ENV, fetchImpl: fake }), {
    allowed: false,
    retryAfterSec: 42,
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, URL_);
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${TOKEN}`);
  const command = JSON.parse(calls[0].init.body) as unknown[];
  assert.equal(command[0], "EVAL");
  assert.equal(command[2], 1);
  assert.equal(command[3], "sightwork:rate:plan:1.2.3.4");
  assert.deepEqual(command.slice(4), [30, 600]);
});

test("a shared store failure pauses paid routes instead of removing the limit", async () => {
  for (const fake of [
    (async () => ({ ok: false, status: 503, json: async () => ({}) })) as StateFetch,
    (async () => ({ ok: true, status: 200, json: async () => ({ error: "bad command" }) })) as StateFetch,
    (async () => ({ ok: true, status: 200, json: async () => ({ result: "nonsense" }) })) as StateFetch,
    (async () => {
      throw new Error("offline");
    }) as StateFetch,
  ]) {
    assert.deepEqual(
      await checkPaidRateLimit(createRateLimiter(30, 600_000), "plan:1.2.3.4", 30, 600_000, { env: ENV, fetchImpl: fake }),
      { allowed: false, retryAfterSec: 30, unavailable: true },
    );
  }
});

test("stateStore accepts only a secure URL and a plausible token", () => {
  assert.deepEqual(stateStore(ENV), { url: URL_, token: TOKEN });
  assert.equal(stateStore({}), null);
  assert.equal(stateStore({ ...ENV, SIGHTWORK_STATE_URL: "http://localhost:6379" }), null);
  assert.equal(stateStore({ ...ENV, SIGHTWORK_STATE_TOKEN: "short" }), null);
  assert.equal(stateStore({ ...ENV, SIGHTWORK_STATE_URL: `${URL_}/` })?.url, URL_);
});
