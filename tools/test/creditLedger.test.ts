import { test } from "node:test";
import assert from "node:assert/strict";
import {
  confirmPackCredit,
  ledgerEnabled,
  packBalance,
  releasePackCredit,
  reservePackCredit,
} from "@/lib/billing/creditLedger";
import type { StateFetch } from "@/lib/ops/stateStore";

const URL_ = "https://sw-state.example.upstash.io";
const TOKEN = "t".repeat(32);
const ENV = { SIGHTWORK_STATE_URL: URL_, SIGHTWORK_STATE_TOKEN: TOKEN };
const CUSTOMER = "cus_Abc123456";
const RUN = "5b1f8db1-4a2a-4a2a-9e08-123456789abc";

function answer(result: unknown): StateFetch {
  return async () => ({ ok: true, status: 200, json: async () => ({ result }) });
}

test("ledger is used only when the shared store is configured", () => {
  assert.equal(ledgerEnabled(ENV), true);
  assert.equal(ledgerEnabled({}), false);
});

test("packBalance seeds from Stripe and returns used plus active holds", async () => {
  let body = "";
  const fake: StateFetch = async (_url, init) => {
    body = init.body;
    return { ok: true, status: 200, json: async () => ({ result: [3, 1] }) };
  };
  assert.deepEqual(await packBalance(CUSTOMER, 3, { env: ENV, fetchImpl: fake }), { ok: true, used: 3, held: 1 });
  const command = JSON.parse(body) as unknown[];
  assert.equal(command[0], "EVAL");
  assert.equal(command[2], 2);
  assert.equal(command[3], "sightwork:credit:cus_Abc123456:used");
  assert.equal(command[4], "sightwork:credit:cus_Abc123456:holds");
  assert.equal(command[5], 3);
});

test("reserve, confirm, and release send atomic commands with run-scoped keys", async () => {
  const calls: unknown[][] = [];
  const replies = [
    { result: [1, "reserved", 2] },
    { result: [1, "confirmed", 3] },
    { result: [1, "released", 3] },
  ];
  const fake: StateFetch = async (_url, init) => {
    calls.push(JSON.parse(init.body) as unknown[]);
    return { ok: true, status: 200, json: async () => replies.shift() };
  };
  assert.deepEqual(await reservePackCredit(CUSTOMER, RUN, 5, { env: ENV, fetchImpl: fake }), { ok: true, used: 2 });
  assert.deepEqual(await confirmPackCredit(CUSTOMER, RUN, { env: ENV, fetchImpl: fake }), { ok: true, used: 3 });
  assert.deepEqual(await releasePackCredit(CUSTOMER, RUN, { env: ENV, fetchImpl: fake }), { ok: true, used: 3 });
  assert.equal(calls.length, 3);
  for (const command of calls) {
    assert.equal(command[0], "EVAL");
    assert.equal(command[3], "sightwork:credit:cus_Abc123456:used");
    assert.equal(command[4], "sightwork:credit:cus_Abc123456:holds");
    assert.equal(command[5], `sightwork:credit:cus_Abc123456:run:${RUN}`);
  }
  assert.deepEqual(calls[0].slice(6), [5, RUN, 900, 86400]);
});

test("pack exhaustion, duplicate runs, and missing holds are reported without throwing", async () => {
  assert.deepEqual(
    await reservePackCredit(CUSTOMER, RUN, 5, { env: ENV, fetchImpl: answer([0, "used-up", 5]) }),
    { ok: false, reason: "used-up" },
  );
  assert.deepEqual(
    await reservePackCredit(CUSTOMER, RUN, 5, { env: ENV, fetchImpl: answer([0, "duplicate", 0]) }),
    { ok: false, reason: "duplicate" },
  );
  assert.deepEqual(
    await confirmPackCredit(CUSTOMER, RUN, { env: ENV, fetchImpl: answer([0, "missing", 3]) }),
    { ok: false, reason: "missing" },
  );
  assert.deepEqual(
    await releasePackCredit(CUSTOMER, RUN, { env: ENV, fetchImpl: answer([0, "confirmed", 3]) }),
    { ok: false, reason: "missing" },
  );
});

test("a store outage is unavailable and invalid ids never reach the network", async () => {
  const offline: StateFetch = async () => {
    throw new Error("offline");
  };
  assert.deepEqual(await packBalance(CUSTOMER, 1, { env: ENV, fetchImpl: offline }), { ok: false });
  assert.deepEqual(await reservePackCredit(CUSTOMER, RUN, 2, { env: ENV, fetchImpl: offline }), {
    ok: false,
    reason: "unavailable",
  });
  assert.deepEqual(await confirmPackCredit(CUSTOMER, RUN, { env: ENV, fetchImpl: offline }), {
    ok: false,
    reason: "unavailable",
  });
  assert.deepEqual(await releasePackCredit(CUSTOMER, RUN, { env: ENV, fetchImpl: offline }), {
    ok: false,
    reason: "unavailable",
  });
  const never: StateFetch = async () => {
    throw new Error("must not be called");
  };
  assert.deepEqual(await reservePackCredit("bad", RUN, 2, { env: ENV, fetchImpl: never }), {
    ok: false,
    reason: "unavailable",
  });
  assert.deepEqual(await confirmPackCredit(CUSTOMER, "short", { env: ENV, fetchImpl: never }), {
    ok: false,
    reason: "unavailable",
  });
});
