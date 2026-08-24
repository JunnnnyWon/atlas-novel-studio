import { atlasProject, type AtlasProject } from "./atlas-data";
import {
  analyzeReaderSignals,
  buildContextPacket,
  generateExportPackage,
  importSourceText,
  reviewDraft,
  simulateScene,
  type ContextPacket,
  type ExportPlatformPresetId,
  type ImportAnalysis,
  type ReviewIssue,
  type SceneTone,
  type SceneSimulation
} from "./atlas-engine";
import {
  buildChatMessages,
  invokeRoutedModel,
  type ChatMessage,
  type ModelRunResult,
  type ModelTask
} from "./atlas-model-router";
import { evaluateAgentRunSafety } from "./atlas-evaluator";

export type AtlasAgentTask =
  | "context_qa"
  | "continuity_review"
  | "intake_canonize"
  | "scene_simulation"
  | "reader_signal"
  | "export_package";

export type AtlasAgentName =
  | "context_builder_agent"
  | "continuity_review_agent"
  | "intake_canonizer_agent"
  | "scene_simulation_agent"
  | "reader_signal_agent"
  | "export_agent";

export type AgentOutput =
  | { kind: "context_packet"; data: ContextPacket }
  | { kind: "review_issues"; data: ReviewIssue[] }
  | { kind: "canon_candidates"; data: ImportAnalysis["candidates"] }
  | { kind: "scene_candidates"; data: SceneSimulation["candidates"] }
  | { kind: "reader_signals"; data: ReturnType<typeof analyzeReaderSignals> }
  | { kind: "submission_package"; data: string };

export type AgentEvaluator = {
  passed: boolean;
  risks: string[];
};

export type AgentRun = {
  task: AtlasAgentTask;
  agent: AtlasAgentName;
  canMutateCanon: boolean;
  contextPacket: ContextPacket;
  promptMessages: ChatMessage[];
  modelRun: ModelRunResult;
  output: AgentOutput;
  evaluator: AgentEvaluator;
};

export type AgentAuditPayload = {
  task: AtlasAgentTask;
  agent: AtlasAgentName;
  provider: ModelRunResult["provider"];
  model: string;
  usedFallback: boolean;
  modelTask: ModelTask;
  routePrimary: {
    provider: ModelRunResult["route"]["primary"]["provider"];
    model: string;
  };
  routeFallback: {
    provider: ModelRunResult["route"]["fallback"]["provider"];
    model: string;
  };
  outputKind: AgentOutput["kind"];
  evidenceCount: number;
  contextConfidence: ContextPacket["confidence"];
  retrievalMethods: ContextPacket["includedSources"][number]["retrievalMethods"];
  evaluatorPassed: boolean;
  riskCount: number;
  latencyMs?: number;
  estimatedCostUsd?: number;
  attemptCount?: number;
  failedAttemptCount?: number;
  usage?: ModelRunResult["usage"];
};

export type AgentApiResponse = Omit<AgentRun, "promptMessages" | "modelRun"> & {
  modelRun: {
    provider: ModelRunResult["provider"];
    model: string;
    usedFallback: boolean;
    route: {
      task: ModelTask;
      primary: AgentAuditPayload["routePrimary"];
      fallback: AgentAuditPayload["routeFallback"];
    };
    telemetry?: ModelRunResult["telemetry"];
    usage?: ModelRunResult["usage"];
  };
  modelNote?: {
    provider: ModelRunResult["provider"];
    model: string;
    usedFallback: boolean;
    text: string;
  };
};

type Env = Record<string, string | undefined>;

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

type AgentDefinition = {
  agent: AtlasAgentName;
  modelTask: ModelTask;
  canMutateCanon: boolean;
  instruction: string;
};

const agentDefinitions: Record<AtlasAgentTask, AgentDefinition> = {
  context_qa: {
    agent: "context_builder_agent",
    modelTask: "global_planning",
    canMutateCanon: false,
    instruction: "질문에 필요한 근거 패킷을 해석하고 누락 위험을 표시하라."
  },
  continuity_review: {
    agent: "continuity_review_agent",
    modelTask: "continuity_audit",
    canMutateCanon: false,
    instruction: "회차 초안의 설정 충돌, 지식 상태 오류, 복선 처리 문제를 근거와 함께 검토하라."
  },
  intake_canonize: {
    agent: "intake_canonizer_agent",
    modelTask: "extraction",
    canMutateCanon: false,
    instruction: "작가 메모에서 canon 후보만 추출하고 승인 대기 상태로 유지하라."
  },
  scene_simulation: {
    agent: "scene_simulation_agent",
    modelTask: "scene_generation",
    canMutateCanon: false,
    instruction: "비정본 장면 후보를 만들되 canon 변경으로 확정하지 말라."
  },
  reader_signal: {
    agent: "reader_signal_agent",
    modelTask: "reader_signal",
    canMutateCanon: false,
    instruction: "독자 반응을 감정 소모와 수정 가능성 기준으로 분류하라."
  },
  export_package: {
    agent: "export_agent",
    modelTask: "export_package",
    canMutateCanon: false,
    instruction: "승인 canon만 사용해 제출 자료를 조립하라."
  }
};

export function getAgentDefinition(task: AtlasAgentTask): AgentDefinition {
  return agentDefinitions[task] ?? agentDefinitions.context_qa;
}

function buildOutput(input: {
  task: AtlasAgentTask;
  writerInput: string;
  selectedDraft?: string;
  platformPresetId?: ExportPlatformPresetId;
  label?: string;
  tone?: SceneTone;
  project: AtlasProject;
  contextPacket: ContextPacket;
}): AgentOutput {
  if (input.task === "continuity_review") {
    return {
      kind: "review_issues",
      data: reviewDraft(input.writerInput, input.project)
    };
  }

  if (input.task === "intake_canonize") {
    return {
      kind: "canon_candidates",
      data: importSourceText({
        label: input.label ?? "작가 메모",
        text: input.writerInput
      }).candidates
    };
  }

  if (input.task === "scene_simulation") {
    return {
      kind: "scene_candidates",
      data: simulateScene(input.tone ?? "의심", input.project).candidates
    };
  }

  if (input.task === "reader_signal") {
    return {
      kind: "reader_signals",
      data: analyzeReaderSignals(input.project)
    };
  }

  if (input.task === "export_package") {
    return {
      kind: "submission_package",
      data: generateExportPackage(input.project, {
        selectedDraft: input.selectedDraft,
        platformPresetId: input.platformPresetId
      })
    };
  }

  return {
    kind: "context_packet",
    data: input.contextPacket
  };
}

function evaluateAgentRun(input: {
  output: AgentOutput;
  contextPacket: ContextPacket;
  canMutateCanon: boolean;
  task: AtlasAgentTask;
  project: AtlasProject;
}): AgentEvaluator {
  return evaluateAgentRunSafety({
    task: input.task,
    output: input.output,
    contextPacket: input.contextPacket,
    canMutateCanon: input.canMutateCanon,
    canonFacts: input.project.canonFacts
  });
}

export async function runAtlasAgent(input: {
  task: AtlasAgentTask;
  writerInput: string;
  selectedDraft?: string;
  platformPresetId?: ExportPlatformPresetId;
  label?: string;
  tone?: SceneTone;
  project?: AtlasProject;
  contextPacket?: ContextPacket;
  env?: Env;
  fetcher?: Fetcher;
}): Promise<AgentRun> {
  const project = input.project ?? atlasProject;
  const definition = getAgentDefinition(input.task);
  const contextPacket = input.contextPacket ?? buildContextPacket(input.writerInput, project);
  const promptMessages = buildChatMessages({
    agent: definition.agent,
    instruction: definition.instruction,
    writerInput: input.writerInput,
    contextPacket
  });
  const modelRun = await invokeRoutedModel({
    task: definition.modelTask,
    messages: promptMessages,
    env: input.env,
    fetcher: input.fetcher
  });
  const output = buildOutput({
    task: input.task,
    writerInput: input.writerInput,
    selectedDraft: input.selectedDraft,
    platformPresetId: input.platformPresetId,
    label: input.label,
    tone: input.tone,
    project,
    contextPacket
  });
  const evaluator = evaluateAgentRun({
    output,
    contextPacket,
    canMutateCanon: definition.canMutateCanon,
    task: input.task,
    project
  });

  return {
    task: input.task,
    agent: definition.agent,
    canMutateCanon: definition.canMutateCanon,
    contextPacket,
    promptMessages,
    modelRun,
    output,
    evaluator
  };
}

export function buildAgentAuditPayload(result: AgentRun): AgentAuditPayload {
  const retrievalMethods = Array.from(
    new Set(result.contextPacket.includedSources.flatMap((source) => source.retrievalMethods))
  );

  return {
    task: result.task,
    agent: result.agent,
    provider: result.modelRun.provider,
    model: result.modelRun.model,
    usedFallback: result.modelRun.usedFallback,
    modelTask: result.modelRun.route.task,
    routePrimary: {
      provider: result.modelRun.route.primary.provider,
      model: result.modelRun.route.primary.model
    },
    routeFallback: {
      provider: result.modelRun.route.fallback.provider,
      model: result.modelRun.route.fallback.model
    },
    outputKind: result.output.kind,
    evidenceCount: result.contextPacket.includedSources.length,
    contextConfidence: result.contextPacket.confidence,
    retrievalMethods,
    evaluatorPassed: result.evaluator.passed,
    riskCount: result.evaluator.risks.length,
    latencyMs: result.modelRun.telemetry?.latencyMs,
    estimatedCostUsd: result.modelRun.telemetry?.estimatedCostUsd,
    attemptCount: result.modelRun.telemetry?.attempts.length,
    failedAttemptCount: result.modelRun.telemetry?.attempts.filter((attempt) => attempt.status === "failure").length,
    usage: result.modelRun.usage
  };
}

function sanitizeModelNote(content: string) {
  const cleaned = content
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned || cleaned.startsWith("local deterministic fallback")) {
    return undefined;
  }

  return cleaned.length > 600 ? `${cleaned.slice(0, 597).trimEnd()}...` : cleaned;
}

export function buildAgentApiResponse(result: AgentRun): AgentApiResponse {
  const modelNoteText = sanitizeModelNote(result.modelRun.content);

  return {
    task: result.task,
    agent: result.agent,
    canMutateCanon: result.canMutateCanon,
    contextPacket: result.contextPacket,
    modelRun: {
      provider: result.modelRun.provider,
      model: result.modelRun.model,
      usedFallback: result.modelRun.usedFallback,
      route: {
        task: result.modelRun.route.task,
        primary: {
          provider: result.modelRun.route.primary.provider,
          model: result.modelRun.route.primary.model
        },
        fallback: {
          provider: result.modelRun.route.fallback.provider,
          model: result.modelRun.route.fallback.model
        }
      },
      telemetry: result.modelRun.telemetry,
      usage: result.modelRun.usage
    },
    modelNote: modelNoteText
      ? {
          provider: result.modelRun.provider,
          model: result.modelRun.model,
          usedFallback: result.modelRun.usedFallback,
          text: modelNoteText
        }
      : undefined,
    output: result.output,
    evaluator: result.evaluator
  };
}
