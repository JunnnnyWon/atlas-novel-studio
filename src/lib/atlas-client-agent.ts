import type { AgentApiResponse, AtlasAgentTask } from "./atlas-agent-harness";
import type { ExportPlatformPresetId, SceneTone } from "./atlas-engine";
import { withAtlasClientAuth, type AtlasWorkspaceScope } from "./atlas-client-auth";

type ClientAgentFetcher = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

export type AtlasClientAgentInput = AtlasWorkspaceScope & {
  task: AtlasAgentTask;
  writerInput: string;
  selectedDraft?: string;
  platformPresetId?: ExportPlatformPresetId;
  label?: string;
  tone?: SceneTone;
  betaToken?: string;
  fetcher?: ClientAgentFetcher;
};

async function failureMessage(response: Response) {
  const payload = (await response.json().catch(() => ({}))) as { reason?: string; error?: string };
  return payload.reason ?? payload.error ?? `HTTP ${response.status}`;
}

export async function runAtlasClientAgent(input: AtlasClientAgentInput): Promise<AgentApiResponse> {
  const fetcher = input.fetcher ?? fetch;
  const response = await fetcher(
    "/api/agent",
    withAtlasClientAuth(
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          task: input.task,
          writerInput: input.writerInput,
          ...(input.selectedDraft ? { selectedDraft: input.selectedDraft } : {}),
          ...(input.platformPresetId ? { platformPresetId: input.platformPresetId } : {}),
          ...(input.label ? { label: input.label } : {}),
          ...(input.tone ? { tone: input.tone } : {})
        })
      },
      input.betaToken,
      {
        tenantId: input.tenantId,
        workspaceId: input.workspaceId
      }
    )
  );

  if (!response.ok) {
    throw new Error(`AI 에이전트 실행 실패: ${await failureMessage(response)}`);
  }

  return (await response.json()) as AgentApiResponse;
}
