import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { appendAuditEvent, readAuditEvents } from "./atlas-audit";

const tempRoots: string[] = [];

async function tempAuditPath() {
  const root = await mkdtemp(join(tmpdir(), "atlas-audit-"));
  tempRoots.push(root);
  return join(root, "tenants", "writer-a", "audit", "novel-1.jsonl");
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("atlas audit log", () => {
  it("appends JSONL audit events in order", async () => {
    const auditPath = await tempAuditPath();

    await appendAuditEvent(
      {
        tenantId: "writer-a",
        workspaceId: "novel-1",
        type: "workspace.saved",
        actor: "writer",
        payload: { sources: 1, canonFacts: 0 }
      },
      auditPath
    );
    await appendAuditEvent(
      {
        tenantId: "writer-a",
        workspaceId: "novel-1",
        type: "agent.run",
        actor: "agent",
        payload: { task: "continuity_review", provider: "local" }
      },
      auditPath
    );

    const events = await readAuditEvents(auditPath);
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      tenantId: "writer-a",
      workspaceId: "novel-1",
      type: "workspace.saved",
      actor: "writer",
      payload: { sources: 1, canonFacts: 0 }
    });
    expect(events[0]?.at).toEqual(expect.any(String));
    expect(events[1]?.type).toBe("agent.run");
  });

  it("returns an empty list when the audit file does not exist", async () => {
    const auditPath = await tempAuditPath();

    await expect(readAuditEvents(auditPath)).resolves.toEqual([]);
  });
});
