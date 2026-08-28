function envFlag(name: string, defaultOn: boolean): boolean {
  const value = process.env[name]?.trim().toLowerCase();
  if (value === "0" || value === "false" || value === "off") return false;
  if (value === "1" || value === "true" || value === "on") return true;
  return defaultOn;
}

/** Source/canon lifecycle v2. Default ON; set ATLAS2_SOURCE_LIFECYCLE_V2=0 to use the old retrieval path. */
export function sourceLifecycleV2Enabled(): boolean {
  return envFlag("ATLAS2_SOURCE_LIFECYCLE_V2", true);
}

/** Recovery drafts on version conflict. Default ON. */
export function recoveryDraftEnabled(): boolean {
  return envFlag("ATLAS2_RECOVERY_DRAFT", true);
}
