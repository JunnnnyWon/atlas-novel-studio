const baseUrl = (process.env.ATLAS_E2E_BASE_URL ?? "http://127.0.0.1:3000").replace(/\/+$/g, "");
const betaToken = process.env.ATLAS_E2E_BETA_TOKEN ?? process.env.ATLAS_BETA_ACCESS_TOKEN ?? "e2e-correct-token";

const headers = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${betaToken}`,
};

async function call(id, method, path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`[${id}] ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
  }
  return text ? JSON.parse(text) : {};
}

const health = await call("health", "GET", "/api/health");
if (!health.ok) throw new Error("[health] expected ok health response");
console.log("[ok] health");

const created = await call("from-manuscript", "POST", "/api/atlas2/projects/from-manuscript", {
  title: "API smoke 작품",
  chapterTitle: "1화",
  content: "스모크 픽스처 문장입니다. 설정 추출 없이 저장만 확인합니다.",
});
const project = created.project;
if (!project?.id || !project.manuscripts?.[0]?.id) {
  throw new Error("[from-manuscript] expected a project with one chapter");
}
console.log("[ok] from-manuscript");

const loaded = await call("get-project", "GET", `/api/atlas2/projects/${project.id}`);
if (loaded.project?.id !== project.id) throw new Error("[get-project] expected the created project");
console.log("[ok] get-project");

const exportResponse = await fetch(`${baseUrl}/api/atlas2/projects/${project.id}/exports`, {
  method: "POST",
  headers,
  body: JSON.stringify({
    format: "json",
    manuscripts: true,
    chapterIds: [project.manuscripts[0].id],
    jsonBackup: true,
    includeUnverifiedCanon: true,
  }),
});
if (!exportResponse.ok) {
  const text = await exportResponse.text();
  throw new Error(`[export] ${exportResponse.status}: ${text.slice(0, 500)}`);
}
const exported = await exportResponse.json();
if (!JSON.stringify(exported).includes("스모크 픽스처")) {
  throw new Error("[export] selected chapter body was not preserved");
}
console.log("[ok] export");

console.log("[done] atlas2 API integration smoke passed");
