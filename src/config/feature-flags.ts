/**
 * Feature flags for the Flarebill API.
 *
 * Flags are read at request time (per call) from process.env, so flipping a
 * flag in the environment takes effect on the next request without requiring
 * any in-memory state mutation. This is what makes the "no backfill"
 * guarantee structural: past confirmed checkouts are never revisited.
 *
 * Convention: every flag maps to env var `FF_<UPPER_SNAKE_NAME>`. Default is
 * always `false` when the env var is unset or not a recognized truthy value.
 */

export type FeatureFlag = "enterprise_referral_first_charge_discount";

export const FEATURE_FLAGS = {
  ENTERPRISE_REFERRAL_FIRST_CHARGE_DISCOUNT:
    "enterprise_referral_first_charge_discount" as const,
} satisfies Record<string, FeatureFlag>;

const TRUTHY = new Set(["1", "true", "yes", "on"]);

function envKeyFor(flag: FeatureFlag): string {
  return `FF_${flag.toUpperCase()}`;
}

/**
 * Returns whether the given feature flag is enabled, read from the current
 * process environment. Defaults to `false` if the env var is unset or set
 * to anything that isn't an explicitly truthy token.
 */
export function isFeatureEnabled(flag: FeatureFlag): boolean {
  const raw = process.env[envKeyFor(flag)];
  if (raw === undefined) return false;
  return TRUTHY.has(raw.trim().toLowerCase());
}
