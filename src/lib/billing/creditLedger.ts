// Atomic plan-pack credits. Server only.
//
// Stripe remains the purchase record. This ledger tracks how many finished plans a pack has used
// and which random run ids currently hold a credit. A hold is taken before a paid run starts,
// confirmed when the server produces a plan, or released when the run fails first. Holds expire
// after 15 minutes, so a crashed server cannot keep a credit forever.
import { stateCommand, stateStore, type StateCtx } from "../ops/stateStore";

const CUSTOMER = /^cus_[A-Za-z0-9]{6,64}$/;
const RUN = /^[A-Za-z0-9-]{16,80}$/;
const HOLD_SECONDS = 15 * 60;
const RUN_STATE_SECONDS = 24 * 60 * 60;

const keys = (customer: string) => ({
  used: `sightwork:credit:${customer}:used`,
  holds: `sightwork:credit:${customer}:holds`,
  run: (runId: string) => `sightwork:credit:${customer}:run:${runId}`,
});

const BALANCE_SCRIPT = `
local t = redis.call("TIME")
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
redis.call("ZREMRANGEBYSCORE", KEYS[2], "-inf", now)
if not redis.call("GET", KEYS[1]) then redis.call("SET", KEYS[1], ARGV[1], "NX") end
return {redis.call("GET", KEYS[1]), redis.call("ZCARD", KEYS[2])}
`;

const RESERVE_SCRIPT = `
local t = redis.call("TIME")
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
redis.call("ZREMRANGEBYSCORE", KEYS[2], "-inf", now)
if redis.call("EXISTS", KEYS[3]) == 1 then return {0, "duplicate", 0} end
local used = tonumber(redis.call("GET", KEYS[1]) or "0")
local held = tonumber(redis.call("ZCARD", KEYS[2]))
if used + held >= tonumber(ARGV[1]) then return {0, "used-up", used + held} end
redis.call("ZADD", KEYS[2], now + tonumber(ARGV[3]) * 1000, ARGV[2])
redis.call("SET", KEYS[3], "held", "EX", ARGV[4])
return {1, "reserved", used + held + 1}
`;

const CONFIRM_SCRIPT = `
local state = redis.call("GET", KEYS[3])
if state == "confirmed" then return {1, "confirmed", redis.call("GET", KEYS[1])} end
if state ~= "held" then return {0, "missing", redis.call("GET", KEYS[1])} end
redis.call("ZREM", KEYS[2], ARGV[1])
local used = redis.call("INCR", KEYS[1])
redis.call("SET", KEYS[3], "confirmed", "EX", ARGV[2])
return {1, "confirmed", used}
`;

const RELEASE_SCRIPT = `
local state = redis.call("GET", KEYS[3])
if state == "released" then return {1, "released", redis.call("GET", KEYS[1])} end
if state ~= "held" then return {0, state or "missing", redis.call("GET", KEYS[1])} end
redis.call("ZREM", KEYS[2], ARGV[1])
redis.call("SET", KEYS[3], "released", "EX", ARGV[2])
return {1, "released", redis.call("GET", KEYS[1])}
`;

export type PackBalance = { ok: true; used: number; held: number } | { ok: false };
export type CreditResult =
  | { ok: true; used: number }
  | { ok: false; reason: "used-up" | "duplicate" | "missing" | "unavailable" };

function validCustomer(customer: string): boolean {
  return typeof customer === "string" && CUSTOMER.test(customer);
}

function validRun(runId: string): boolean {
  return typeof runId === "string" && RUN.test(runId);
}

function numberAt(row: unknown, index: number): number | null {
  if (!Array.isArray(row)) return null;
  const n = Number(row[index]);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/** True when the shared store is configured, so pack entitlement should use the ledger. */
export function ledgerEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return stateStore(env) !== null;
}

/**
 * Seeds a new customer's ledger with Stripe's existing used count, clears expired holds, and
 * returns the balance. Once seeded, the ledger's count is authoritative.
 */
export async function packBalance(
  customer: string,
  stripeUsed: number,
  ctx: StateCtx = {},
): Promise<PackBalance> {
  if (!validCustomer(customer) || !Number.isSafeInteger(stripeUsed) || stripeUsed < 0) return { ok: false };
  const store = stateStore(ctx.env ?? process.env);
  if (!store) return { ok: false };
  try {
    const k = keys(customer);
    const row = await stateCommand(store, ["EVAL", BALANCE_SCRIPT, 2, k.used, k.holds, stripeUsed], ctx);
    const used = numberAt(row, 0);
    const held = numberAt(row, 1);
    return used === null || held === null ? { ok: false } : { ok: true, used, held };
  } catch {
    return { ok: false };
  }
}

/** Holds one pack credit for a run before any model call starts. */
export async function reservePackCredit(
  customer: string,
  runId: string,
  bought: number,
  ctx: StateCtx = {},
): Promise<CreditResult> {
  if (!validCustomer(customer) || !validRun(runId) || !Number.isSafeInteger(bought) || bought < 1) {
    return { ok: false, reason: "unavailable" };
  }
  const store = stateStore(ctx.env ?? process.env);
  if (!store) return { ok: false, reason: "unavailable" };
  try {
    const k = keys(customer);
    const row = await stateCommand(
      store,
      ["EVAL", RESERVE_SCRIPT, 3, k.used, k.holds, k.run(runId), bought, runId, HOLD_SECONDS, RUN_STATE_SECONDS],
      ctx,
    );
    if (!Array.isArray(row)) return { ok: false, reason: "unavailable" };
    const code = Number(row[0]);
    const label = String(row[1]);
    const used = numberAt(row, 2);
    if (code === 1 && label === "reserved" && used !== null) return { ok: true, used };
    if (code === 0 && label === "used-up") return { ok: false, reason: "used-up" };
    if (code === 0 && label === "duplicate") return { ok: false, reason: "duplicate" };
    return { ok: false, reason: "unavailable" };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

/** Turns a held credit into a used credit once the server has produced a plan. */
export async function confirmPackCredit(customer: string, runId: string, ctx: StateCtx = {}): Promise<CreditResult> {
  if (!validCustomer(customer) || !validRun(runId)) return { ok: false, reason: "unavailable" };
  const store = stateStore(ctx.env ?? process.env);
  if (!store) return { ok: false, reason: "unavailable" };
  try {
    const k = keys(customer);
    const row = await stateCommand(
      store,
      ["EVAL", CONFIRM_SCRIPT, 3, k.used, k.holds, k.run(runId), runId, RUN_STATE_SECONDS],
      ctx,
    );
    if (!Array.isArray(row)) return { ok: false, reason: "unavailable" };
    const code = Number(row[0]);
    const label = String(row[1]);
    const used = numberAt(row, 2);
    if (code === 1 && label === "confirmed" && used !== null) return { ok: true, used };
    if (code === 0 && label === "missing") return { ok: false, reason: "missing" };
    return { ok: false, reason: "unavailable" };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

/** Releases a held credit when a run fails before producing a plan. */
export async function releasePackCredit(customer: string, runId: string, ctx: StateCtx = {}): Promise<CreditResult> {
  if (!validCustomer(customer) || !validRun(runId)) return { ok: false, reason: "unavailable" };
  const store = stateStore(ctx.env ?? process.env);
  if (!store) return { ok: false, reason: "unavailable" };
  try {
    const k = keys(customer);
    const row = await stateCommand(
      store,
      ["EVAL", RELEASE_SCRIPT, 3, k.used, k.holds, k.run(runId), runId, RUN_STATE_SECONDS],
      ctx,
    );
    if (!Array.isArray(row)) return { ok: false, reason: "unavailable" };
    const code = Number(row[0]);
    const label = String(row[1]);
    const used = numberAt(row, 2);
    if (code === 1 && label === "released" && used !== null) return { ok: true, used };
    if (code === 0 && (label === "missing" || label === "confirmed")) return { ok: false, reason: "missing" };
    return { ok: false, reason: "unavailable" };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
