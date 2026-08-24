export type AtlasE2eStep = {
  id: string;
  method: "GET" | "POST";
  path: string;
  body?: Record<string, unknown>;
};

export type AtlasE2eRequest = AtlasE2eStep & {
  url: string;
  headers: Record<string, string>;
};

export const ATLAS_OWNER_E2E_SCENARIO: AtlasE2eStep[] = [
  {
    id: "health",
    method: "GET",
    path: "/api/health"
  },
  {
    id: "project-start",
    method: "POST",
    path: "/api/project/start",
    body: {
      topic: "탑을 오르는 마법사가 사라진 스승의 일지를 발견하며 왕국의 금기를 추적하는 판타지",
      persist: true
    }
  },
  {
    id: "source-import",
    method: "POST",
    path: "/api/import",
    body: {
      label: "E2E 세계관 메모",
      text: "인물 아린은 기억을 잃은 마법사다. 장소 은빛 도서관은 마법 계약이 보관되는 곳이다.",
      persist: true
    }
  },
  {
    id: "context-query",
    method: "POST",
    path: "/api/context",
    body: {
      query: "아린과 은빛 도서관의 관계는 무엇인가?"
    }
  },
  {
    id: "agent-review",
    method: "POST",
    path: "/api/agent",
    body: {
      task: "continuity_review",
      writerInput: "아린은 은빛 도서관에서 기억을 되찾기도 전에 모든 금기를 이해했다."
    }
  },
  {
    id: "scene-lab",
    method: "POST",
    path: "/api/scene",
    body: {
      tone: "의심"
    }
  },
  {
    id: "export-package",
    method: "POST",
    path: "/api/export",
    body: {
      selectedDraft: "E2E 선택 원고: 아린은 은빛 도서관의 잠긴 문 앞에서 스승의 필체를 발견했다."
    }
  },
  {
    id: "feedback",
    method: "POST",
    path: "/api/feedback",
    body: {
      category: "quality",
      area: "e2e-smoke",
      severity: "low",
      message: "자동화된 localhost owner flow smoke check"
    }
  }
];

export function buildE2eSmokeRequests(
  baseUrl: string,
  scope: { tenantId: string; workspaceId: string },
  betaToken?: string
): AtlasE2eRequest[] {
  const normalizedBaseUrl = baseUrl.replace(/\/+$/g, "");
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Atlas-Tenant": scope.tenantId,
    "X-Atlas-Workspace": scope.workspaceId
  };
  if (betaToken) {
    headers.Authorization = `Bearer ${betaToken}`;
  }

  return ATLAS_OWNER_E2E_SCENARIO.map((step) => ({
    ...step,
    url: `${normalizedBaseUrl}${step.path}`,
    headers
  }));
}
