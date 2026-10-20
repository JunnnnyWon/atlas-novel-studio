#!/usr/bin/env node
// CI dependency audit gate.
//
// Fails on any high/critical advisory, with one narrow escape hatch: an
// advisory listed in AUDIT_EXCEPTIONS is tolerated only while it (a) has not
// expired and (b) does not reach production dependencies (`--omit=dev`).
// Production dependencies are never exempt.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const AUDIT_EXCEPTIONS = [
  {
    advisory: "GHSA-vfj7-8cjw-p6xm",
    package: "braces",
    reason: "No patched braces release exists (<=3.0.3 affected). Reached only via eslint-config-next → "
      + "@next/eslint-plugin-next → fast-glob → micromatch at lint time; not shipped in the app image.",
    expires: "2027-01-31",
  },
];

const BLOCKING = new Set(["high", "critical"]);

function advisoryId(url = "") {
  return url.match(/GHSA-[a-z0-9-]+/i)?.[0] ?? url;
}

/** Map package name -> blocking advisory IDs found directly on that package. */
export function blockingAdvisories(report) {
  const found = new Map();
  for (const [name, vuln] of Object.entries(report?.vulnerabilities ?? {})) {
    for (const via of vuln.via ?? []) {
      if (typeof via !== "object" || !BLOCKING.has(via.severity)) continue;
      const ids = found.get(name) ?? new Set();
      ids.add(advisoryId(via.url));
      found.set(name, ids);
    }
  }
  return found;
}

export function evaluateAudit({ full, prod, exceptions = AUDIT_EXCEPTIONS, now = new Date() }) {
  const prodAdvisories = blockingAdvisories(prod);
  const failures = [];
  const tolerated = [];
  for (const [name, ids] of prodAdvisories) {
    for (const id of ids) failures.push(`${name} ${id} affects production dependencies`);
  }
  const prodIds = new Set([...prodAdvisories.values()].flatMap((ids) => [...ids]));
  for (const [name, ids] of blockingAdvisories(full)) {
    for (const id of ids) {
      if (prodIds.has(id)) continue;
      const exception = exceptions.find((item) => item.advisory === id && item.package === name);
      if (!exception) failures.push(`${name} ${id} (dev) has no audit exception`);
      else if (new Date(`${exception.expires}T23:59:59Z`) < now) failures.push(`${name} ${id} exception expired on ${exception.expires}`);
      else tolerated.push(`${name} ${id} (dev-only, until ${exception.expires})`);
    }
  }
  return { ok: failures.length === 0, failures, tolerated };
}

function npmAuditJson(args) {
  try {
    return JSON.parse(execFileSync("npm", ["audit", "--json", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
  } catch (error) {
    // npm audit exits non-zero when it finds anything; the JSON is still on stdout.
    if (error.stdout) return JSON.parse(error.stdout);
    throw error;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const result = evaluateAudit({ full: npmAuditJson([]), prod: npmAuditJson(["--omit=dev"]) });
  for (const line of result.tolerated) console.log(`tolerated: ${line}`);
  for (const line of result.failures) console.error(`blocking: ${line}`);
  console.log(result.ok ? "audit gate: pass" : "audit gate: fail");
  process.exit(result.ok ? 0 : 1);
}
