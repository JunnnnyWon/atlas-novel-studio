import { readFileSync } from "node:fs";
import { join } from "node:path";

const ENV_FILES = ["env", "../env", ".env.local"];

let fileValues: Record<string, string> | undefined;

function parseEnvFile(raw: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.+?)\s*$/);
    if (!match) continue;
    values[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
  return values;
}

function loadEnvFiles(): Record<string, string> {
  if (fileValues) return fileValues;
  const merged: Record<string, string> = {};
  for (const rel of ENV_FILES) {
    try {
      Object.assign(merged, parseEnvFile(readFileSync(join(process.cwd(), rel), "utf8")));
    } catch {
      // file not present
    }
  }
  fileValues = merged;
  return merged;
}

export function readRepoEnv(name: string): string | null {
  const fromProcess = process.env[name]?.trim();
  if (fromProcess) return fromProcess;
  // E2E stub runs must stay deterministic and must not spend real API credits
  // through keys that happen to sit in the local env file.
  if (process.env.ATLAS2_E2E_STUB === "1") return null;
  const fromFile = loadEnvFiles()[name]?.trim();
  return fromFile || null;
}

export function resetRepoEnvFileCache(): void {
  fileValues = undefined;
}
