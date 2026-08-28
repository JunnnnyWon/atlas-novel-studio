import { createHash } from "node:crypto";

export function manuscriptChecksum(content: string, contentRich?: unknown): string {
  return createHash("sha256").update(`${content}\0${JSON.stringify(contentRich ?? null)}`).digest("hex");
}

export function selectedTextHash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
