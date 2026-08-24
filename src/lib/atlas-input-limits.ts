type InputLimitEnv = Record<string, string | undefined>;

export const defaultMaxAgentInputBytes = 200_000;
export const defaultMaxContextQueryBytes = 20_000;
export const defaultMaxReviewDraftBytes = 200_000;

function positiveInteger(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function resolveMaxAgentInputBytes(env: InputLimitEnv = process.env) {
  return positiveInteger(env.ATLAS_MAX_AGENT_INPUT_BYTES, defaultMaxAgentInputBytes);
}

export function resolveMaxContextQueryBytes(env: InputLimitEnv = process.env) {
  return positiveInteger(env.ATLAS_MAX_CONTEXT_QUERY_BYTES, defaultMaxContextQueryBytes);
}

export function resolveMaxReviewDraftBytes(env: InputLimitEnv = process.env) {
  return positiveInteger(env.ATLAS_MAX_REVIEW_DRAFT_BYTES, defaultMaxReviewDraftBytes);
}

export function textExceedsMaxBytes(text: string, maxBytes: number) {
  return Buffer.byteLength(text, "utf8") > maxBytes;
}
