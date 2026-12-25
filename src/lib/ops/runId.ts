/** Header and shape for one random operational id per real run. Never tied to a visitor or device. */
export const RUN_ID_HEADER = "x-sightwork-run-id";

const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validRunId(value: string | null | undefined): value is string {
  return typeof value === "string" && RUN_ID.test(value);
}
