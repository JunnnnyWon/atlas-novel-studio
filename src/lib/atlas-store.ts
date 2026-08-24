import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  applyCanonDecision,
  hydrateWorkspaceState,
  markCanonForSourceRevalidation,
  type CanonCandidate,
  type WorkspacePatch
} from "./atlas-engine";
import type { EvidenceSource } from "./atlas-data";

export function defaultWorkspacePath(root = process.cwd()) {
  return join(root, "data", "workspaces", "default.json");
}

export async function readWorkspacePatch(filePath = defaultWorkspacePath()): Promise<WorkspacePatch> {
  try {
    return hydrateWorkspaceState(await readFile(filePath, "utf8"));
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "ENOENT") {
      return { sources: [], canonFacts: [] };
    }
    throw error;
  }
}

export async function writeWorkspacePatch(
  patch: WorkspacePatch,
  filePath = defaultWorkspacePath()
): Promise<WorkspacePatch> {
  const current = await readWorkspacePatch(filePath);
  const sanitized = hydrateWorkspaceState(JSON.stringify(markCanonForSourceRevalidation(current, patch)));
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(sanitized, null, 2)}\n`, "utf8");
  return sanitized;
}

export async function updateWorkspacePatch(
  updater: (patch: WorkspacePatch) => WorkspacePatch,
  filePath = defaultWorkspacePath()
): Promise<WorkspacePatch> {
  const current = await readWorkspacePatch(filePath);
  return writeWorkspacePatch(updater(current), filePath);
}

export async function persistEvidenceSource(
  source: EvidenceSource,
  filePath = defaultWorkspacePath()
): Promise<WorkspacePatch> {
  return updateWorkspacePatch((current) => ({
    project: current.project,
    sources: current.sources.some((storedSource) => storedSource.id === source.id)
      ? current.sources
      : current.sources.concat(source),
    canonFacts: current.canonFacts
  }), filePath);
}

export async function persistCanonDecision(
  input: {
    source?: EvidenceSource;
    candidate: CanonCandidate;
    decision: "approve" | "reject";
  },
  filePath = defaultWorkspacePath()
): Promise<WorkspacePatch> {
  return updateWorkspacePatch((current) => {
    const sources = input.source && !current.sources.some((source) => source.id === input.source?.id)
      ? current.sources.concat(input.source)
      : current.sources;

    return applyCanonDecision({
      projectPatch: {
        project: current.project,
        sources,
        canonFacts: current.canonFacts
      },
      candidate: input.candidate,
      decision: input.decision
    });
  }, filePath);
}
