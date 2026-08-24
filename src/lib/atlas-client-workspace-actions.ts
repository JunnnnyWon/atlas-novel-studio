import { atlasProject, type AtlasProject } from "./atlas-data";
import {
  analyzeReaderSignals,
  buildContextPacket,
  generateExportPackage,
  type WorkspacePatch,
  type ContextPacket,
  type ExportPlatformPresetId,
  type ReaderSignal
} from "./atlas-engine";
import type { AgentApiResponse } from "./atlas-agent-harness";
import { runAtlasClientAgent, type AtlasClientAgentInput } from "./atlas-client-agent";
import { withAtlasClientAuth } from "./atlas-client-auth";
import { generateWorkspacePatchFromTopic } from "./atlas-project-genesis";

type ClientActionAuth = Pick<
  AtlasClientAgentInput,
  "betaToken" | "tenantId" | "workspaceId" | "fetcher"
>;

export type ReaderSignalClientActionResult = {
  signals: ReaderSignal[];
  packet: ContextPacket;
  message: string;
  usedServer: boolean;
  modelNote?: AgentApiResponse["modelNote"];
};

export type ExportPackageClientActionResult = {
  exportPackage: string;
  packet: ContextPacket;
  message: string;
  usedServer: boolean;
  modelNote?: AgentApiResponse["modelNote"];
};

export type StartProjectClientActionResult = {
  patch: WorkspacePatch;
  message: string;
  usedServer: boolean;
  modelRun: {
    provider: string;
    model: string;
    usedFallback: boolean;
  };
};

async function responseFailureMessage(response: Response) {
  const payload = (await response.json().catch(() => ({}))) as { reason?: string; error?: string };
  return payload.reason ?? payload.error ?? `HTTP ${response.status}`;
}

export async function startProjectClientAction(
  input: ClientActionAuth & { topic: string }
): Promise<StartProjectClientActionResult> {
  const fetcher = input.fetcher ?? fetch;

  try {
    const response = await fetcher(
      "/api/project/start",
      withAtlasClientAuth(
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            topic: input.topic,
            persist: true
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
      throw new Error(await responseFailureMessage(response));
    }

    const payload = (await response.json()) as {
      patch: WorkspacePatch;
      source?: string;
      modelRun?: StartProjectClientActionResult["modelRun"];
    };

    return {
      patch: payload.patch,
      message: `프로젝트 생성 완료: ${payload.modelRun?.provider ?? payload.source ?? "server"}/${payload.modelRun?.model ?? "unknown"}`,
      usedServer: true,
      modelRun: payload.modelRun ?? {
        provider: payload.source ?? "server",
        model: "unknown",
        usedFallback: false
      }
    };
  } catch (error) {
    const local = await generateWorkspacePatchFromTopic({ topic: input.topic, env: {} });
    return {
      patch: local.patch,
      message: error instanceof Error
        ? `${error.message} 로컬 프로젝트 생성으로 대체했습니다.`
        : "프로젝트 생성 API 실패. 로컬 프로젝트 생성으로 대체했습니다.",
      usedServer: false,
      modelRun: {
        provider: local.modelRun.provider,
        model: local.modelRun.model,
        usedFallback: local.modelRun.usedFallback
      }
    };
  }
}

export async function runReaderSignalClientAction(
  input: ClientActionAuth & { project?: AtlasProject } = {}
): Promise<ReaderSignalClientActionResult> {
  const project = input.project ?? atlasProject;

  try {
    const result = await runAtlasClientAgent({
      task: "reader_signal",
      writerInput: "독자 반응을 분류하고 수정 가치가 있는 신호만 정리해줘.",
      betaToken: input.betaToken,
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      fetcher: input.fetcher
    });

    if (result.output.kind !== "reader_signals") {
      throw new Error("reader_signal agent returned unexpected output");
    }

    return {
      signals: result.output.data,
      packet: result.contextPacket,
      message: `독자 반응 에이전트 완료: ${result.modelRun.provider}/${result.modelRun.model}`,
      usedServer: true,
      modelNote: result.modelNote
    };
  } catch (error) {
    return {
      signals: analyzeReaderSignals(project),
      packet: buildContextPacket("독자 반응", project),
      message: error instanceof Error
        ? `${error.message} 로컬 독자 반응으로 대체했습니다.`
        : "독자 반응 에이전트 실행 실패. 로컬 독자 반응으로 대체했습니다.",
      usedServer: false
    };
  }
}

export async function runExportPackageClientAction(
  input: ClientActionAuth & {
    project?: AtlasProject;
    selectedDraft?: string;
    platformPresetId?: ExportPlatformPresetId;
  } = {}
): Promise<ExportPackageClientActionResult> {
  const project = input.project ?? atlasProject;
  const selectedDraft = input.selectedDraft?.trim();
  const platformPresetId = input.platformPresetId;

  try {
    const result = await runAtlasClientAgent({
      task: "export_package",
      writerInput: selectedDraft
        ? `승인된 canon과 회차 설계를 사용하고, 작가가 선택한 현재 초안을 샘플 원고로 사용해 ${platformPresetId ?? "generic-webnovel"} 제출 패키지를 생성해줘.`
        : `승인된 canon과 회차 설계를 사용해 ${platformPresetId ?? "generic-webnovel"} 제출 패키지를 생성해줘.`,
      selectedDraft,
      platformPresetId,
      betaToken: input.betaToken,
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      fetcher: input.fetcher
    });

    if (result.output.kind !== "submission_package") {
      throw new Error("export_package agent returned unexpected output");
    }

    return {
      exportPackage: result.output.data,
      packet: result.contextPacket,
      message: `제출 패키지 에이전트 완료: ${result.modelRun.provider}/${result.modelRun.model}`,
      usedServer: true,
      modelNote: result.modelNote
    };
  } catch (error) {
    return {
      exportPackage: generateExportPackage(project, { selectedDraft, platformPresetId }),
      packet: buildContextPacket("제출 패키지", project),
      message: error instanceof Error
        ? `${error.message} 로컬 제출 패키지로 대체했습니다.`
        : "제출 패키지 에이전트 실행 실패. 로컬 제출 패키지로 대체했습니다.",
      usedServer: false
    };
  }
}
