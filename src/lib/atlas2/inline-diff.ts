export type InlineDiffPart = { type: "eq" | "del" | "ins"; text: string };

export function inlineDiff(before: string, after: string): InlineDiffPart[] {
  if (before === after) return before ? [{ type: "eq", text: before }] : [];
  let prefix = 0;
  const maxPrefix = Math.min(before.length, after.length);
  while (prefix < maxPrefix && before[prefix] === after[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < before.length - prefix
    && suffix < after.length - prefix
    && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const parts: InlineDiffPart[] = [];
  if (prefix) parts.push({ type: "eq", text: before.slice(0, prefix) });
  const deleted = before.slice(prefix, before.length - suffix);
  const inserted = after.slice(prefix, after.length - suffix);
  if (deleted) parts.push({ type: "del", text: deleted });
  if (inserted) parts.push({ type: "ins", text: inserted });
  if (suffix) parts.push({ type: "eq", text: before.slice(before.length - suffix) });
  return parts;
}

export function characterDelta(before: string, after: string) {
  return after.length - before.length;
}
