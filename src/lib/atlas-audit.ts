import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";

export type AtlasAuditEventType =
  | "workspace.saved"
  | "project.started"
  | "source.imported"
  | "source.ocr.queued"
  | "source.ocr.processed"
  | "canon.candidate.edited"
  | "canon.candidate.merged"
  | "canon.reviewed"
  | "canon.approved"
  | "canon.rejected"
  | "reader.imported"
  | "feedback.submitted"
  | "agent.run";

export type AtlasAuditActor = "writer" | "agent" | "system";

export type AtlasAuditEvent = {
  at: string;
  tenantId: string;
  workspaceId: string;
  type: AtlasAuditEventType;
  actor: AtlasAuditActor;
  payload: Record<string, unknown>;
};

export type AtlasAuditEventInput = Omit<AtlasAuditEvent, "at"> & {
  at?: string;
};

export async function appendAuditEvent(
  input: AtlasAuditEventInput,
  auditPath: string
): Promise<AtlasAuditEvent> {
  const event: AtlasAuditEvent = {
    at: input.at ?? new Date().toISOString(),
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    type: input.type,
    actor: input.actor,
    payload: input.payload
  };

  await mkdir(dirname(auditPath), { recursive: true });
  await appendFile(auditPath, `${JSON.stringify(event)}\n`, "utf8");
  return event;
}

export async function readAuditEvents(auditPath: string): Promise<AtlasAuditEvent[]> {
  try {
    const raw = await readFile(auditPath, "utf8");
    return raw
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line) as AtlasAuditEvent);
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "ENOENT") {
      return [];
    }
    throw error;
  }
}
