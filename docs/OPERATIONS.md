# SightWork operations

## Paid-run records

Each real run from the current browser gets one random run id. It is sent in the `x-sightwork-run-id` header with the transcription and plan requests and is never stored as a visitor id or cookie.

Server logs use that id to join the run's events. The records contain:

- the route and random run id;
- whether the run used a plan pack or subscription;
- the failing step and model cost for failures;
- the model cost for completed runs;
- pack-credit hold, confirm, release, and failure events.

The browser does not send a key or code in a log record. Only the server sees the paid access code.

## Alerts

Set `SIGHTWORK_ALERT_WEBHOOK_URL` to an https webhook, such as a Slack incoming webhook or a small automation endpoint. Without it, alerts are off.

The webhook receives JSON with a plain `text` line and structured fields. SightWork sends an alert when:

- a paid plan or transcription run fails;
- a run hits the per-run model spend cap;
- a pack credit hold, confirm, or release fails;
- the shared rate-limit or credit store is unavailable.

Alerts contain only operational data: event name, route, random run id, failing step, model cost, paid-plan kind, and a short reason. They never contain access codes, API keys, emails, videos, or plans.

The sender waits at most two seconds and never throws. If the webhook is slow or down, the user's response still completes. Treat alerts as signals to inspect the server logs, not as a billing ledger.

## Store outage behavior

When `SIGHTWORK_STATE_URL` and `SIGHTWORK_STATE_TOKEN` are configured and the store cannot be reached, paid plan and transcription routes return a temporary 503 instead of running without a shared rate limit or credit check. Users see a plain message to try again shortly. The fallback per-instance limiter and Stripe metadata path apply only when no shared store is configured.
