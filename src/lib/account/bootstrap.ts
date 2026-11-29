import { initialExercises, initialGoals, initialProfile, initialSettings } from "@/lib/db/seed";
import { selectFirst } from "@/lib/cloud/read";
import { Tx } from "@/lib/cloud/tx";
import { nowIso } from "@/lib/utils/ids";

/**
 * A new account has no rows. "Start fresh" writes the defaults v1 seeded
 * into a new browser: profile, targets, settings and exercise library. Every
 * insert ignores rows that already exist, so two devices initialising at the
 * same moment cannot create duplicates.
 *
 * It deliberately does NOT record a weigh-in. v1 logged the brief's 90 kg as
 * a weigh-in dated the day EVOLV was first opened; in a cloud account that
 * date is just the day the account was set up, so the entry was invented
 * data that could shadow a real weigh-in for that day. Weights come only from
 * the user or from imported reports.
 */
export async function isAccountInitialized(): Promise<boolean> {
  return (await selectFirst("userProfiles", { fields: [] })) !== null;
}

export function buildFreshAccountTx(): Tx {
  const now = nowIso();
  return new Tx()
    .insertIgnore("userProfiles", [initialProfile(now) as unknown as Record<string, unknown>])
    .insertIgnore("applicationSettings", [initialSettings(now) as unknown as Record<string, unknown>])
    .insertIgnore("goalVersions", [initialGoals(now) as unknown as Record<string, unknown>])
    .insertIgnore("exerciseLibrary", initialExercises(now) as unknown as Record<string, unknown>[]);
}

export async function startFresh(): Promise<void> {
  await buildFreshAccountTx().commit();
}
