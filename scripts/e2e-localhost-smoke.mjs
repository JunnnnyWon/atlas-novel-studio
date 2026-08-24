const scenario = [
  ["health", "GET", "/api/health"],
  ["project-start", "POST", "/api/project/start", {
    topic: "탑을 오르는 마법사가 사라진 스승의 일지를 발견하며 왕국의 금기를 추적하는 판타지",
    persist: true
  }],
  ["source-import", "POST", "/api/import", {
    label: "E2E 세계관 메모",
    text: "인물 아린은 기억을 잃은 마법사다. 장소 은빛 도서관은 마법 계약이 보관되는 곳이다.",
    persist: true
  }],
  ["context-query", "POST", "/api/context", {
    query: "아린과 은빛 도서관의 관계는 무엇인가?"
  }],
  ["agent-review", "POST", "/api/agent", {
    task: "continuity_review",
    writerInput: "아린은 은빛 도서관에서 기억을 되찾기도 전에 모든 금기를 이해했다."
  }],
  ["scene-lab", "POST", "/api/scene", { tone: "의심" }],
  ["export-package", "POST", "/api/export", {
    selectedDraft: "E2E 선택 원고: 아린은 은빛 도서관의 잠긴 문 앞에서 스승의 필체를 발견했다."
  }],
  ["feedback", "POST", "/api/feedback", {
    category: "quality",
    area: "e2e-smoke",
    severity: "low",
    message: "자동화된 localhost owner flow smoke check"
  }]
];

const baseUrl = (process.env.ATLAS_E2E_BASE_URL ?? "http://localhost:3000").replace(/\/+$/g, "");
const tenantId = process.env.ATLAS_E2E_TENANT ?? "e2e-writer";
const workspaceId = process.env.ATLAS_E2E_WORKSPACE ?? `smoke-${Date.now()}`;
const betaToken = process.env.ATLAS_E2E_BETA_TOKEN ?? process.env.ATLAS_BETA_ACCESS_TOKEN;

const headers = {
  "Content-Type": "application/json",
  "X-Atlas-Tenant": tenantId,
  "X-Atlas-Workspace": workspaceId
};
if (betaToken) {
  headers.Authorization = `Bearer ${betaToken}`;
}

for (const [id, method, path, body] of scenario) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`[${id}] ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
  }
  const payload = text ? JSON.parse(text) : {};
  if (id === "health" && !payload.ok) {
    throw new Error("[health] expected ok health response");
  }
  if (id === "project-start" && !payload.patch?.project?.title) {
    throw new Error("[project-start] expected generated project patch");
  }
  if (id === "export-package" && !JSON.stringify(payload).includes("E2E 선택 원고")) {
    throw new Error("[export-package] selected draft was not preserved");
  }
  console.log(`[ok] ${id}`);
}

console.log(`[done] atlas owner E2E smoke passed for ${tenantId}/${workspaceId}`);
