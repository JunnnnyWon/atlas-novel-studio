import { adminQuery } from "./atlas-admin-store";

/**
 * One readable timeline per project for the admin console.
 * Merges writer actions (product events + daily writing totals), AI calls (usage ledger),
 * feedback, and system/audit records. No manuscript or prompt text is read here.
 */

export type ProjectLogCategory = "writer" | "ai" | "feedback" | "system" | "navigation";

export type ProjectLogEntry = {
  id: string;
  at: string;
  category: ProjectLogCategory;
  type: string;
  label: string;
  detail: string | null;
  tone: "ok" | "warn" | "danger" | "idle";
  actor: { id: string | null; email: string | null; name: string | null };
  chapter: { id: string; title: string | null } | null;
  meta: Record<string, unknown>;
};

export type ProjectLog = {
  projectId: string;
  entries: ProjectLogEntry[];
  summary: {
    total: number;
    byCategory: Record<ProjectLogCategory, number>;
    aiCostUsd: number;
    aiRuns: number;
    aiFailures: number;
    charsAdded: number;
    lastActivityAt: string | null;
    actors: Array<{ id: string; email: string | null; name: string | null; count: number }>;
  };
  hasMore: boolean;
};

type Row = Record<string, unknown>;

const LABELS: Record<string, string> = {
  "project.created": "작품 만들기",
  "project.started": "작품 시작",
  "project.opened": "작품 열기",
  "project.archived": "작품 보관",
  "project.unarchived": "보관 해제",
  "project.restored_from_backup": "백업에서 복원",
  "chapter.created": "회차 만들기",
  "chapter.opened": "회차 열기",
  "chapter.saved": "원고 저장",
  "chapter.version_saved": "버전 저장",
  "chapter.deleted": "회차 삭제",
  "chapter.restored": "회차 복원",
  "chapter.merged": "회차 합치기",
  "chapter.split": "회차 나누기",
  "chapter.reordered": "회차 순서 변경",
  "chapter.status_changed": "회차 상태 변경",
  "chapter.meta_updated": "회차 정보 수정",
  "chapter.analyzed": "회차 분석",
  "chapter.conflict_recovered": "저장 충돌 복구",
  "overview.suggested": "개요 제안 받기",
  "overview.edited": "개요 수정",
  "canon.approve": "설정 승인",
  "canon.approved": "설정 승인",
  "canon.reject": "설정 거절",
  "canon.rejected": "설정 거절",
  "canon.retire": "설정 폐기",
  "canon.decided": "설정 결정",
  "canon.candidate.edited": "설정 후보 수정",
  "canon.candidate.merged": "설정 후보 합치기",
  "review.job_started": "검수 시작",
  "review.run": "검수 실행",
  "review.report": "검수 결과",
  "review.issue_updated": "검수 지적 처리",
  "review.deleted": "검수 삭제",
  "ask.asked": "물어보기",
  "ask.feedback": "답변 평가",
  "ask.pinned": "답변 고정",
  "ask.citation_opened": "근거 열기",
  "ask.followup_suggestion_used": "후속 질문 사용",
  "assist.requested": "문장 도움 요청",
  "assist.applied": "문장 도움 적용",
  "assist.apply": "문장 도움 적용",
  "import.previewed": "가져오기 미리보기",
  "import.batch_created": "파일 가져오기 시작",
  "import.batch_uploaded": "파일 올리기",
  "import.batch_analyzed": "가져온 파일 분석",
  "import.batch_retried": "가져오기 재시도",
  "import.batch_canceled": "가져오기 취소",
  "source.imported": "자료 넣기",
  "source.ingested": "자료 읽기",
  "source.ocr.queued": "OCR 대기",
  "source.ocr.processed": "OCR 완료",
  "note.created": "메모 남기기",
  "note.updated": "메모 수정",
  "note.accept": "메모 반영",
  "note.acted": "메모 처리",
  "version.history_opened": "버전 기록 열기",
  "version.previewed": "이전 버전 보기",
  "member.invited": "멤버 초대",
  "member.removed": "멤버 내보내기",
  "member.role_changed": "멤버 역할 변경",
  "export.created": "내보내기",
  "recovery.resolved": "복구본 처리",
  "editor.paste": "붙여넣기",
  "session.started": "접속",
  "page.view": "화면 보기",
  "page.engaged": "화면 체류",
  "ui.click": "클릭",
  "feedback.opened": "피드백 창 열기",
  "feedback.submitted": "피드백 보내기",
  "feedback.nps_shown": "만족도 질문 표시",
  "feedback.nps_dismissed": "만족도 질문 닫기",
  "client.error": "화면 오류",
  "client.unhandled_rejection": "화면 오류",
  "admin.project_view": "관리자가 작품 열람",
  "admin.llm_view": "관리자가 AI 기록 열람",
  "auth.login": "로그인",
  "auth.signup": "가입",
};

const TASK_LABELS: Record<string, string> = {
  extract: "설정 추출",
  overview: "개요 제안",
  review: "검수",
  assist: "문장 도움",
  context: "물어보기",
  genesis: "작품 생성",
  continuity_review: "연속성 검수",
  scene_simulation: "장면 실험",
  split: "회차 나누기",
};

const ASK_KINDS: Record<string, string> = {
  knowledge: "인물이 아는 것",
  foreshadow: "복선",
  relationship: "관계",
  timeline: "시간 순서",
  fact: "설정 확인",
  free: "자유 질문",
};

const NAVIGATION = new Set(["page.view", "page.engaged", "ui.click", "session.started"]);
const NOISE = new Set(["perf.web_vital"]);

function str(value: unknown) {
  return value == null ? null : String(value);
}

function num(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function iso(value: unknown) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

async function safe(text: string, values: unknown[]): Promise<Row[]> {
  try {
    return (await adminQuery(text, values)).rows;
  } catch {
    return [];
  }
}

export function projectLogLabel(type: string): string {
  if (LABELS[type]) return LABELS[type];
  if (type.endsWith(".failed")) return `${projectLogLabel(type.slice(0, -".failed".length))} 실패`;
  return type;
}

function money(value: number) {
  if (value <= 0) return "$0";
  return value >= 1 ? `$${value.toFixed(2)}` : `$${value.toFixed(4)}`;
}

function seconds(ms: unknown) {
  const value = num(ms);
  if (!value) return null;
  return value >= 1000 ? `${(value / 1000).toFixed(1)}초` : `${Math.round(value)}ms`;
}

/** Short Korean description of a product event's props. Never includes text bodies. */
export function describeProductEvent(type: string, props: Record<string, unknown>): string | null {
  const parts: string[] = [];
  if (type === "chapter.opened" && props.chars != null) parts.push(`${num(props.chars).toLocaleString("ko-KR")}자`);
  if (type.startsWith("ask.")) {
    const kind = str(props.kind ?? props.requestedKind);
    if (kind) parts.push(ASK_KINDS[kind] ?? kind);
    if (props.verdict) parts.push(`판정 ${props.verdict}`);
    if (props.feedback) parts.push(props.feedback === "helpful" ? "도움 됨" : "도움 안 됨");
    if (props.citations != null) parts.push(`근거 ${num(props.citations)}개`);
    if (props.followUp === true) parts.push("후속 질문");
    if (props.fromSelection === true) parts.push("선택한 부분");
  }
  if (type.startsWith("canon.")) {
    if (props.kind) parts.push(String(props.kind));
    if (props.confidence != null) parts.push(`확신 ${Math.round(num(props.confidence) * 100)}%`);
  }
  if (type === "chapter.status_changed" && props.to) parts.push(`→ ${props.to}`);
  if (type === "page.view" || type === "page.engaged") {
    if (props.path) parts.push(String(props.path));
    if (props.engagedMs) parts.push(seconds(props.engagedMs) ?? "");
  }
  if (type === "ui.click" && props.label) parts.push(String(props.label).slice(0, 40));
  if (type === "editor.paste" && props.chars != null) parts.push(`${num(props.chars).toLocaleString("ko-KR")}자`);
  if (props.provider && !type.startsWith("ask.")) parts.push(String(props.provider));
  if (props.fallback === true) parts.push("대체 모델");
  const latency = seconds(props.latencyMs);
  if (latency && !NAVIGATION.has(type)) parts.push(latency);
  const status = num(props.status);
  if (status >= 400) parts.push(`오류 ${status}`);
  if (props.error) parts.push(String(props.error).slice(0, 80));
  const text = parts.filter(Boolean).join(" · ");
  return text || null;
}

function productTone(type: string, props: Record<string, unknown>): ProjectLogEntry["tone"] {
  if (type.endsWith(".failed") || type.startsWith("client.") || num(props.status) >= 500) return "danger";
  if (num(props.status) >= 400 || props.fallback === true) return "warn";
  if (NAVIGATION.has(type)) return "idle";
  return "ok";
}

export async function readAdminProjectLog(projectId: string, input: { limit?: number; before?: string | null } = {}): Promise<ProjectLog> {
  const limit = Math.min(Math.max(input.limit ?? 200, 20), 500);
  const before = iso(input.before) ?? null;
  const perSource = limit + 1;
  const values = [projectId, before, perSource];
  const cond = (col: string) => `($2::timestamptz IS NULL OR ${col} < $2::timestamptz)`;

  const [aiTotals, writingTotals, users, chapters, product, writing, usage, feedback, ops, audit] = await Promise.all([
    safe(`SELECT COUNT(*)::text AS runs, COALESCE(SUM(estimated_cost_usd), 0)::text AS cost,
            COUNT(*) FILTER (WHERE used_fallback OR failed_attempt_count > 0 OR provider = 'local')::text AS failures,
            MAX(at) AS last_at
          FROM atlas_usage_events WHERE workspace_id = $1`, [projectId]),
    safe(`SELECT COALESCE(SUM(chars_added), 0)::text AS added, MAX(last_at) AS last_at
          FROM atlas_writing_daily WHERE project_id = $1`, [projectId]),
    safe(`SELECT DISTINCT u.provider_subject AS sub, u.id::text AS id, u.email, u.display_name
          FROM atlas_users u
          WHERE u.provider_subject IN (
            SELECT user_id FROM atlas_product_events WHERE project_id = $1 AND user_id IS NOT NULL
            UNION SELECT user_id FROM atlas_usage_events WHERE workspace_id = $1 AND user_id IS NOT NULL
            UNION SELECT actor_user_id FROM atlas_ops_events WHERE project_id = $1 AND actor_user_id IS NOT NULL AND type NOT LIKE 'admin.%'
            UNION SELECT actor_id FROM atlas2_audit_events WHERE project_id = $1
            UNION SELECT user_id FROM atlas_writing_daily WHERE project_id = $1
          ) OR u.id IN (SELECT user_id FROM atlas2_project_memberships WHERE project_id = $1)`, [projectId]),
    safe(`SELECT id, title FROM atlas_manuscript_chapters WHERE project_id = $1`, [projectId]),
    safe(`SELECT id, at, name, user_id, chapter_id, props FROM atlas_product_events
          WHERE project_id = $1 AND name <> 'perf.web_vital' AND ${cond("at")}
          ORDER BY at DESC LIMIT $3`, values),
    safe(`SELECT day::text AS day, user_id, chars_added, chars_removed, save_count, chapters_touched, last_at FROM atlas_writing_daily
          WHERE project_id = $1 AND ${cond("last_at")}
          ORDER BY last_at DESC LIMIT $3`, values),
    safe(`SELECT id, at, user_id, task, provider, model, used_fallback, estimated_cost_usd, latency_ms, failed_attempt_count
          FROM atlas_usage_events WHERE workspace_id = $1 AND ${cond("at")}
          ORDER BY at DESC LIMIT $3`, values),
    safe(`SELECT id, at, user_id, kind, score, message, status FROM atlas_feedback
          WHERE project_id = $1 AND ${cond("at")}
          ORDER BY at DESC LIMIT $3`, values),
    safe(`SELECT id, at, type, actor_user_id, meta FROM atlas_ops_events
          WHERE project_id = $1 AND type <> 'llm.run' AND type NOT LIKE 'admin.%' AND ${cond("at")}
          ORDER BY at DESC LIMIT $3`, values),
    safe(`SELECT id, created_at AS at, action, actor_id, chapter_id, candidate_id FROM atlas2_audit_events
          WHERE project_id = $1 AND ${cond("created_at")}
          ORDER BY created_at DESC LIMIT $3`, values),
  ]);

  const people = new Map<string, { id: string; email: string | null; name: string | null }>();
  for (const row of users) {
    const person = { id: String(row.id), email: str(row.email), name: str(row.display_name) };
    people.set(String(row.sub), person);
    people.set(String(row.id), person);
  }
  const actorOf = (id: unknown) => {
    const key = str(id);
    if (!key) return { id: null, email: null, name: null };
    return people.get(key) ?? { id: key, email: null, name: null };
  };
  const chapterTitles = new Map(chapters.map((row) => [String(row.id), str(row.title)]));
  const chapterOf = (id: unknown) => {
    const key = str(id);
    return key ? { id: key, title: chapterTitles.get(key) ?? null } : null;
  };

  const entries: ProjectLogEntry[] = [];
  const productKeys = new Set<string>();

  for (const row of product) {
    const type = String(row.name);
    if (NOISE.has(type)) continue;
    const props = obj(row.props);
    const at = iso(row.at) ?? new Date(0).toISOString();
    productKeys.add(`${type.replace(/ed$/, "")}|${str(row.user_id)}|${Math.floor(Date.parse(at) / 10_000)}`);
    entries.push({
      id: `pe-${row.id}`,
      at,
      category: NAVIGATION.has(type) ? "navigation" : type.startsWith("feedback.") ? "feedback" : type.startsWith("client.") ? "system" : "writer",
      type,
      label: projectLogLabel(type),
      detail: describeProductEvent(type, props),
      tone: productTone(type, props),
      actor: actorOf(row.user_id),
      chapter: chapterOf(row.chapter_id),
      meta: props,
    });
  }

  for (const row of writing) {
    const added = num(row.chars_added);
    const removed = num(row.chars_removed);
    const touched = Array.isArray(row.chapters_touched) ? row.chapters_touched.length : 0;
    const day = String(row.day).slice(0, 10);
    entries.push({
      id: `wd-${day}-${row.user_id}`,
      at: iso(row.last_at) ?? `${day}T00:00:00.000Z`,
      category: "writer",
      type: "writing.daily",
      label: `${day.slice(5).replace("-", "/")} 하루 집필`,
      detail: `+${added.toLocaleString("ko-KR")}자 / −${removed.toLocaleString("ko-KR")}자 · 저장 ${num(row.save_count)}번 · 회차 ${touched}개`,
      tone: added > 0 ? "ok" : "idle",
      actor: actorOf(row.user_id),
      chapter: null,
      meta: { day, charsAdded: added, charsRemoved: removed, saveCount: num(row.save_count), chaptersTouched: touched },
    });
  }

  for (const row of usage) {
    const task = String(row.task ?? "");
    const failed = num(row.failed_attempt_count);
    const fallback = row.used_fallback === true;
    const local = String(row.provider) === "local";
    const parts = [`${row.provider}/${row.model}`, money(num(row.estimated_cost_usd)), seconds(row.latency_ms)];
    if (fallback) parts.push("대체 모델 사용");
    if (failed) parts.push(`실패 ${failed}회 후 재시도`);
    entries.push({
      id: `ai-${row.id}`,
      at: iso(row.at) ?? new Date(0).toISOString(),
      category: "ai",
      type: `ai.${task}`,
      label: `AI · ${TASK_LABELS[task] ?? task}`,
      detail: parts.filter(Boolean).join(" · "),
      tone: local ? "danger" : fallback || failed ? "warn" : "ok",
      actor: actorOf(row.user_id),
      chapter: null,
      meta: { task, provider: str(row.provider), model: str(row.model), costUsd: num(row.estimated_cost_usd), latencyMs: num(row.latency_ms), usedFallback: fallback, failedAttempts: failed },
    });
  }

  for (const row of feedback) {
    const kind = String(row.kind);
    const message = str(row.message);
    entries.push({
      id: `fb-${row.id}`,
      at: iso(row.at) ?? new Date(0).toISOString(),
      category: "feedback",
      type: `feedback.${kind}`,
      label: kind === "nps" ? `만족도 ${row.score ?? "—"}점` : "피드백",
      detail: message ? message.slice(0, 160) : null,
      tone: kind === "nps" && num(row.score) <= 6 ? "warn" : "ok",
      actor: actorOf(row.user_id),
      chapter: null,
      meta: { kind, score: row.score == null ? null : num(row.score), status: str(row.status) },
    });
  }

  for (const row of ops) {
    const type = String(row.type);
    const meta = obj(row.meta);
    entries.push({
      id: `ops-${row.id}`,
      at: iso(row.at) ?? new Date(0).toISOString(),
      category: "system",
      type,
      label: projectLogLabel(type),
      detail: describeProductEvent(type, meta),
      tone: type.endsWith(".failed") ? "danger" : "idle",
      actor: actorOf(row.actor_user_id),
      chapter: null,
      meta,
    });
  }

  for (const row of audit) {
    const type = String(row.action);
    const at = iso(row.at) ?? new Date(0).toISOString();
    // The same writer action is usually also a product event; keep only the audit-only ones.
    if (productKeys.has(`${type.replace(/ed$/, "")}|${str(row.actor_id)}|${Math.floor(Date.parse(at) / 10_000)}`)) continue;
    entries.push({
      id: `au-${row.id}`,
      at,
      category: "writer",
      type,
      label: projectLogLabel(type),
      detail: "감사 기록",
      tone: "ok",
      actor: actorOf(row.actor_id),
      chapter: chapterOf(row.chapter_id),
      meta: { candidateId: str(row.candidate_id) },
    });
  }

  entries.sort((left, right) => right.at.localeCompare(left.at) || left.id.localeCompare(right.id));
  const page = entries.slice(0, limit);

  const byCategory: Record<ProjectLogCategory, number> = { writer: 0, ai: 0, feedback: 0, system: 0, navigation: 0 };
  const actorCounts = new Map<string, { id: string; email: string | null; name: string | null; count: number }>();
  for (const entry of page) {
    byCategory[entry.category] += 1;
    if (entry.actor.id && entry.category !== "system") {
      const current = actorCounts.get(entry.actor.id) ?? { ...entry.actor, id: entry.actor.id, count: 0 };
      current.count += 1;
      actorCounts.set(entry.actor.id, current);
    }
  }

  return {
    projectId,
    entries: page,
    summary: {
      total: page.length,
      byCategory,
      // Whole-history totals, independent of the page window.
      aiCostUsd: Number(num(aiTotals[0]?.cost).toFixed(6)),
      aiRuns: num(aiTotals[0]?.runs),
      aiFailures: num(aiTotals[0]?.failures),
      charsAdded: num(writingTotals[0]?.added),
      lastActivityAt: page.find((entry) => entry.category !== "system")?.at ?? null,
      actors: [...actorCounts.values()].sort((left, right) => right.count - left.count),
    },
    hasMore: entries.length > limit,
  };
}
