function envFlag(name: string, defaultOn: boolean): boolean {
  const value = process.env[name]?.trim().toLowerCase();
  if (value === "0" || value === "false" || value === "off") return false;
  if (value === "1" || value === "true" || value === "on") return true;
  return defaultOn;
}

export type RolloutStage = "shadow" | "internal" | "beta10" | "beta100";

export function rolloutStage(): RolloutStage {
  const value = process.env.ATLAS2_ROLLOUT_STAGE?.trim().toLowerCase();
  if (value === "shadow" || value === "internal" || value === "beta10" || value === "beta100") return value;
  return "beta100";
}

export function rolloutPercent(): number {
  const stage = rolloutStage();
  if (stage === "shadow") return 0;
  if (stage === "beta10") return 10;
  if (stage === "beta100") return 100;
  const raw = Number(process.env.ATLAS2_ROLLOUT_PERCENT);
  if (Number.isFinite(raw)) return Math.max(0, Math.min(100, Math.trunc(raw)));
  return stage === "internal" ? 100 : 100;
}

export function actorInRollout(actorId = "anon"): boolean {
  const stage = rolloutStage();
  const allow = (process.env.ATLAS2_INTERNAL_ACTORS || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (stage === "internal") {
    return allow.length === 0 || allow.includes(actorId);
  }
  const percent = rolloutPercent();
  if (percent >= 100) return true;
  if (percent <= 0) return false;
  let hash = 0;
  for (let index = 0; index < actorId.length; index += 1) {
    hash = (hash + actorId.charCodeAt(index) * (index + 17)) % 100;
  }
  return hash < percent;
}

/** Source/canon lifecycle v2. Default ON; set ATLAS2_SOURCE_LIFECYCLE_V2=0 to use the old retrieval path. */
export function sourceLifecycleV2Enabled(actorId?: string): boolean {
  if (!envFlag("ATLAS2_SOURCE_LIFECYCLE_V2", true)) return false;
  return actorInRollout(actorId);
}

/** Recovery drafts on version conflict. Default ON. */
export function recoveryDraftEnabled(actorId?: string): boolean {
  if (!envFlag("ATLAS2_RECOVERY_DRAFT", true)) return false;
  return actorInRollout(actorId);
}
