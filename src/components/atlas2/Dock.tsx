"use client";

import type { DockPanel } from "@/lib/atlas2/studio-url";
import type { Project } from "@/lib/atlas2/types";
import { BatchImporter } from "./BatchImporter";
import type { LiveDraft } from "./ManuscriptEditor";
import { AssistResultPanel, type AssistSession } from "./AssistResultPanel";
import { Coord, Head, KindBadge, ProviderTag, fallbackNotice } from "./studio-shared";
import { client } from "./client";
import { Icon } from "./Icon";
import { Dialog } from "./Dialog";
import { Menu } from "./Menu";
import { useConfirm } from "./Confirm";
import { useEffect, useMemo, useRef, useState } from "react";
import { approvedCanonFacts, groupCanonByTitle, searchBibleGroups } from "@/lib/atlas2/bible-index";
import { approvedCanonAt, knowledgeSlice, relationshipSlice } from "@/lib/atlas2/temporal-canon";
import { buildSpanIndex, isReadableCitationRef, sourceRef } from "@/lib/atlas2/citation";
import { shouldSubmitOnEnter } from "@/lib/atlas2/ime";
import { visibleChapters } from "@/lib/atlas2/source-lifecycle";
import {
  INCLUDE_LABEL,
  PRESET_INCLUDE,
  PRESET_LABEL,
  type ExportInclude,
  type ExportPreset,
} from "@/lib/atlas2/export-presets";
import type { AskKind, AskSelection, AskVerdict, CanonKind, ContextAnswer, ContextCitation, DraftReview, ReviewCategory, ReviewJob } from "@/lib/atlas2/types";
import { ASK_KIND_LABEL, ASK_KINDS, ASK_VERDICT_LABEL } from "@/lib/atlas2/ask-kinds";
import { track } from "@/lib/atlas-client-analytics";
import { ASK_REQUEST_EVENT, takePendingAsk, type AskRequestDetail } from "@/lib/atlas2/ask-request";
import { CANON_KIND_LABEL, REVIEW_CATEGORY_LABEL } from "@/lib/atlas2/types";
import { withAskRetrievalSources } from "@/lib/atlas2/ask-grounding";
import { isOverviewWritten } from "@/lib/atlas2/overview-status";
import { FE15, PENDING_INBOX_LABEL, writerText } from "@/lib/atlas2/studio-copy";
import { defaultAskScope } from "@/lib/atlas2/ask-scope";
import { formatAskAnswer, parseAskSpans, stripInlineMarkdown, type AskSpan } from "@/lib/atlas2/ask-answer-format";
import { isOpenReviewIssue } from "@/lib/atlas2/review-issues";

export type AssistantPanel = Exclude<DockPanel, "chapters">;

/** Tabs of the assistant column. Chapters live in the left sidebar, not here. */
export const DOCK_TABS: { key: AssistantPanel; label: string; short?: string }[] = [
  { key: "canon", label: "설정집" },
  { key: "ask", label: "물어보기" },
  { key: "review", label: "설정·연속성 점검", short: "점검" },
  { key: "overview", label: "작품 개요", short: "개요" },
  { key: "assist", label: "다듬기" },
];

export function DockTabs({
  panel,
  onPanel,
}: {
  panel: AssistantPanel;
  onPanel: (panel: DockPanel | null) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const index = DOCK_TABS.findIndex((tab) => tab.key === panel);
    const next = DOCK_TABS[(index + (event.key === "ArrowRight" ? 1 : -1) + DOCK_TABS.length) % DOCK_TABS.length];
    onPanel(next.key);
    window.requestAnimationFrame(() => listRef.current?.querySelector<HTMLButtonElement>(`[data-tab="${next.key}"]`)?.focus());
  };
  return (
    <div className="dock-chrome">
      <div className="dock-tabs" role="tablist" aria-label="도우미" ref={listRef} onKeyDown={onKeyDown}>
        {DOCK_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            data-tab={tab.key}
            className="dock-tab"
            aria-label={tab.label}
            aria-selected={panel === tab.key}
            tabIndex={panel === tab.key ? 0 : -1}
            onClick={() => onPanel(tab.key)}
          >
            {tab.short || tab.label}
          </button>
        ))}
      </div>
      <button type="button" className="icon-command dock-close" onClick={() => onPanel(null)} aria-label={`${FE15.sidePanel} 닫기`} title="닫기 (Esc)">
        <Icon name="close" />
      </button>
    </div>
  );
}

export function Dock({
  project,
  setProject,
  panel,
  onPanel,
  busy,
  setBusy,
  flash,
  readOnly,
  draft,
  onOpenSources,
  onJumpToCitation,
  onOverviewDirtyChange,
  assistSession,
  onOpenInbox,
}: {
  project: Project;
  setProject: (project: Project) => void;
  panel: AssistantPanel;
  onPanel: (panel: DockPanel | null) => void;
  busy: string | null;
  setBusy: (value: string | null) => void;
  flash: (message: string, error?: boolean) => void;
  readOnly: boolean;
  draft: LiveDraft | null;
  onOpenSources: () => void;
  onJumpToCitation?: (citation: ContextCitation) => void;
  onOverviewDirtyChange?: (dirty: boolean) => void;
  assistSession?: AssistSession | null;
  onOpenInbox?: () => void;
}) {
  return (
    <section className="studio-dock-sheet" aria-label={FE15.sidePanel} data-testid="studio-assistant">
      <button type="button" className="dock-handle" aria-label={`${FE15.sidePanel} 닫기`} onClick={() => onPanel(null)} />
      <DockTabs panel={panel} onPanel={onPanel} />
      <div className="dock-body" data-panel={panel} role="tabpanel" aria-label={DOCK_TABS.find((tab) => tab.key === panel)?.label}>
        {panel === "canon" && <BiblePanel project={project} setProject={setProject} flash={flash} readOnly={readOnly} onOpenSources={onOpenSources} onOpenInbox={onOpenInbox} />}
        {panel === "ask" && <AskPanel project={project} setProject={setProject} busy={busy} setBusy={setBusy} flash={flash} readOnly={readOnly} onJumpToCitation={onJumpToCitation} currentChapterId={draft?.chapterId} />}
        {panel === "review" && <ReviewPanel project={project} setProject={setProject} busy={busy} setBusy={setBusy} flash={flash} draft={draft} readOnly={readOnly} onJumpToCitation={onJumpToCitation} />}
        {panel === "overview" && <OverviewPanel project={project} setProject={setProject} busy={busy} setBusy={setBusy} flash={flash} readOnly={readOnly} onDirtyChange={onOverviewDirtyChange} />}
        {panel === "assist" && <AssistResultPanel session={assistSession || null} />}
      </div>
    </section>
  );
}

const SOURCE_KIND_LABEL: Record<string, string> = {
  paste: "붙여넣기",
  note: "메모",
  manuscript: "원고",
  txt: "TXT",
  md: "Markdown",
  docx: "Word",
  pdf: "PDF",
  hwpx: "HWPX",
};

function formatShortDate(timestamp: number) {
  return new Date(timestamp).toLocaleString("ko-KR", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/* ── 설정집 ───────────────────────────────────────────────────────────── */

function AddCanonDialog({
  project,
  flash,
  setProject,
  onClose,
}: {
  project: Project;
  flash: (message: string, error?: boolean) => void;
  setProject: (project: Project) => void;
  onClose: () => void;
}) {
  const chapters = visibleChapters(project);
  const approved = approvedCanonFacts(project.candidates);
  const [title, setTitle] = useState("");
  const [statement, setStatement] = useState("");
  const [kind, setKind] = useState<CanonKind>("character");
  const [validFrom, setValidFrom] = useState("");
  const [knownBy, setKnownBy] = useState("");
  const [supersedes, setSupersedes] = useState("");
  const [saving, setSaving] = useState(false);
  const canSave = title.trim().length >= 1 && statement.trim().length >= 2 && !saving;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      const response = await client.createCanon(project.id, {
        title: title.trim(),
        statement: statement.trim(),
        kind,
        validFromChapterOrder: validFrom ? Number(validFrom) : undefined,
        knownByCharacterIds: knownBy.split(",").map((item) => item.trim()).filter(Boolean),
        supersedesCanonId: supersedes || undefined,
      });
      setProject(response.project);
      flash(`'${title.trim()}' 설정을 설정집에 추가했습니다.`);
      onClose();
    } catch (error) {
      flash((error as Error).message, true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      title="설정 직접 추가"
      description="직접 적은 설정은 확인을 거치지 않고 바로 설정집에 들어갑니다."
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>취소</button>
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={!canSave}>
            {saving ? <span className="spinner" /> : null}
            설정 저장
          </button>
        </>
      )}
    >
      <form className="form-stack" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <div className="grid-2">
          <div className="field-group">
            <label className="label" htmlFor="canon-title">이름</label>
            <input id="canon-title" className="field" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="예: 서윤, 북쪽 등대" aria-label="설정 이름" data-autofocus="" />
          </div>
          <div className="field-group">
            <label className="label" htmlFor="canon-kind">종류</label>
            <select id="canon-kind" className="field" value={kind} onChange={(event) => setKind(event.target.value as CanonKind)} aria-label="설정 종류">
              {(Object.entries(CANON_KIND_LABEL) as [CanonKind, string][]).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </div>
        </div>
        <div className="field-group">
          <label className="label" htmlFor="canon-statement">설정 문장</label>
          <textarea id="canon-statement" className="field compact-textarea" value={statement} onChange={(event) => setStatement(event.target.value)} placeholder="예: 서윤은 등대지기의 딸이며 바다를 두려워한다." aria-label="설정 문장" />
          <span className="field-hint">한 문장에 한 가지 사실만 적으면 점검이 정확해집니다.</span>
        </div>
        <details className="advanced-fields">
          <summary>시점과 관계 <span className="muted">(선택)</span></summary>
          <div className="form-stack">
            <div className="field-group">
              <label className="label" htmlFor="canon-valid-from">언제부터 맞는 설정인가요?</label>
              <select id="canon-valid-from" className="field" value={validFrom} onChange={(event) => setValidFrom(event.target.value)} aria-label="유효 시작 회차">
                <option value="">처음부터</option>
                {chapters.map((chapter) => <option key={chapter.id} value={String(chapter.order)}>{chapter.title}부터</option>)}
              </select>
            </div>
            <div className="field-group">
              <label className="label" htmlFor="canon-known-by">이 사실을 아는 인물</label>
              <input id="canon-known-by" className="field" value={knownBy} onChange={(event) => setKnownBy(event.target.value)} placeholder="예: 서윤, 민호" aria-label="아는 인물" />
              <span className="field-hint">쉼표로 구분합니다. 인물이 모르는 사실을 말하면 점검에서 알려 줍니다.</span>
            </div>
            <div className="field-group">
              <label className="label" htmlFor="canon-supersedes">이 설정으로 바뀌는 이전 설정</label>
              <select id="canon-supersedes" className="field" value={supersedes} onChange={(event) => setSupersedes(event.target.value)} aria-label="대체 설정">
                <option value="">없음</option>
                {approved.map((item) => (
                  <option key={item.id} value={item.id}>{item.title} · {item.statement.slice(0, 32)}{item.statement.length > 32 ? "…" : ""}</option>
                ))}
              </select>
            </div>
          </div>
        </details>
      </form>
    </Dialog>
  );
}

function BiblePanel({
  project,
  setProject,
  flash,
  readOnly,
  onOpenSources,
  onOpenInbox,
}: {
  project: Project;
  setProject: (project: Project) => void;
  flash: (message: string, error?: boolean) => void;
  readOnly: boolean;
  onOpenSources: () => void;
  onOpenInbox?: () => void;
}) {
  const confirm = useConfirm();
  const spanIndex = useMemo(() => buildSpanIndex(project.sources), [project.sources]);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"all" | CanonKind>("all");
  const [throughOrder, setThroughOrder] = useState<"all" | number>("all");
  const [evidenceId, setEvidenceId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const chapters = visibleChapters(project);
  const allApproved = approvedCanonFacts(project.candidates);
  const approved = throughOrder === "all" ? allApproved : approvedCanonAt(project, throughOrder);
  const revalidation = project.candidates.filter((candidate) => candidate.status === "needs_revalidation");
  const pending = project.candidates.filter((candidate) => candidate.status === "pending").length;
  const groups = searchBibleGroups(groupCanonByTitle(approved), query, kind);
  const kindCounts = approved.reduce<Partial<Record<CanonKind, number>>>((acc, item) => {
    acc[item.kind] = (acc[item.kind] || 0) + 1;
    return acc;
  }, {});
  const kinds = (["character", "setting", "event", "relationship", "foreshadowing", "knowledge"] as CanonKind[])
    .filter((key) => kindCounts[key])
    .map((key) => ({ key, label: key === "setting" ? "세계·장소" : CANON_KIND_LABEL[key], count: kindCounts[key] || 0 }));

  const mutate = async (candidateId: string, action: "retire" | "update-approved" | "approve", patch?: { statement?: string }) => {
    try {
      const response = await client.decide(project.id, candidateId, action, patch);
      setProject(response.project);
      return true;
    } catch (error) {
      flash((error as Error).message, true);
      return false;
    }
  };

  const retire = async (candidate: { id: string; title: string }) => {
    const ok = await confirm({
      title: `'${candidate.title}' 설정을 폐기할까요?`,
      body: "설정집과 점검 기준에서 빠집니다. 원고와 근거 문장은 그대로 남습니다.",
      confirmLabel: "폐기",
      danger: true,
    });
    if (ok && await mutate(candidate.id, "retire")) flash("설정을 폐기했습니다.");
  };

  const saveEdit = async (candidateId: string) => {
    const next = editDraft.trim();
    if (next.length < 2) return;
    if (await mutate(candidateId, "update-approved", { statement: next })) {
      setEditingId(null);
      flash("설정 문장을 고쳤습니다.");
    }
  };

  return (
    <div className="dock-panel">
      <Head title="설정집" desc="작가가 확인한 설정만 모입니다. 점검과 물어보기는 이 목록을 기준으로 답합니다." />
      {!readOnly && (
        <div className="panel-actions">
          <button type="button" className="btn btn-sm" onClick={() => setAdding(true)}>
            <Icon name="plus" />
            설정 추가
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onOpenSources}>{FE15.addNote}</button>
        </div>
      )}

      {pending > 0 && onOpenInbox && (
        <button type="button" className="callout callout-warn callout-action" onClick={onOpenInbox}>
          <Icon name="inbox" />
          <span><b>{PENDING_INBOX_LABEL} {pending}개</b>가 확인을 기다립니다. ‘맞아요’를 누른 후보만 여기에 들어옵니다.</span>
          <Icon name="chevron-down" className="callout-chevron" />
        </button>
      )}

      {revalidation.length > 0 && (
        <section className="callout callout-danger" aria-labelledby="revalidation-heading">
          <h3 id="revalidation-heading">재확인 필요 {revalidation.length}</h3>
          <p>근거가 된 원고가 바뀌었습니다. 여전히 맞는 설정인지 확인하세요.</p>
          <ul className="revalidation-list">
            {revalidation.map((candidate) => (
              <li key={candidate.id}>
                <span><b>{stripInlineMarkdown(candidate.title)}</b> {stripInlineMarkdown(writerText(candidate.statement))}</span>
                {!readOnly && <button type="button" className="btn btn-sm" onClick={() => void mutate(candidate.id, "approve")}>여전히 맞아요</button>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {allApproved.length === 0 ? (
        <div className="panel-empty">
          <strong>아직 확인한 설정이 없습니다</strong>
          <p>원고를 쓴 뒤 아래 막대의 <b>{FE15.analyzeChapter}</b>를 누르거나 자료를 넣으면 인물·설정 후보가 모입니다. 후보에 ‘맞아요’를 누르면 여기에 쌓입니다.</p>
        </div>
      ) : (
        <>
          <div className="bible-toolbar">
            <label className="search-field">
              <Icon name="search" />
              <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="이름이나 설정 문장 검색" aria-label="설정집 검색" />
            </label>
            <select className="field field-sm" value={throughOrder === "all" ? "all" : String(throughOrder)} onChange={(event) => setThroughOrder(event.target.value === "all" ? "all" : Number(event.target.value))} aria-label="이 회차 기준">
              <option value="all">전체 회차</option>
              {chapters.map((chapter) => (
                <option key={chapter.id} value={chapter.order}>{chapter.title}까지</option>
              ))}
            </select>
          </div>
          {kinds.length > 1 && (
            <div className="segmented-control bible-filters" aria-label="설정 종류 필터">
              <button type="button" aria-pressed={kind === "all"} onClick={() => setKind("all")}>전체 <span className="num">{approved.length}</span></button>
              {kinds.map((item) => (
                <button key={item.key} type="button" aria-pressed={kind === item.key} onClick={() => setKind(item.key)}>
                  {item.label} <span className="num">{item.count}</span>
                </button>
              ))}
            </div>
          )}
          {typeof throughOrder === "number" && (
            <p className="dock-note">이 시점까지 인물이 아는 사실 {knowledgeSlice(project, { throughChapterOrder: throughOrder }).length}개 · 관계 {relationshipSlice(project, throughOrder).length}개</p>
          )}
          {groups.length === 0 ? <div className="empty-note">검색 조건에 맞는 설정이 없습니다.</div> : (
            <div className="bible-masonry">
              {groups.map((group) => (
                <article className="bible-card" key={group.title}>
                  <header className="bible-card-head">
                    <h3>{group.title}</h3>
                    {group.facts.length > 1 && <span className="count">{group.facts.length}</span>}
                  </header>
                  {group.facts.map((candidate) => (
                    <div className="bible-fact" key={candidate.id}>
                      <div className="bible-fact-meta">
                        <KindBadge kind={candidate.kind} />
                        {candidate.tags.filter((tag) => tag !== CANON_KIND_LABEL[candidate.kind]).length > 0 && (
                          <div className="tag-list">{candidate.tags.filter((tag) => tag !== CANON_KIND_LABEL[candidate.kind]).map((tag) => <span key={tag}>{tag}</span>)}</div>
                        )}
                      </div>
                      {editingId === candidate.id ? (
                        <div className="inline-editor">
                          <textarea
                            className="field compact-textarea"
                            value={editDraft}
                            onChange={(event) => setEditDraft(event.target.value)}
                            aria-label={`${candidate.title} 설정 문장`}
                            autoFocus
                            onKeyDown={(event) => {
                              if (event.key === "Escape") { event.stopPropagation(); setEditingId(null); }
                              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void saveEdit(candidate.id);
                            }}
                          />
                          <div className="btn-row">
                            <button type="button" className="btn btn-sm btn-primary" onClick={() => void saveEdit(candidate.id)} disabled={editDraft.trim().length < 2}>저장</button>
                            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditingId(null)}>취소</button>
                          </div>
                        </div>
                      ) : (
                        <p className="bible-statement">{stripInlineMarkdown(writerText(candidate.statement))}</p>
                      )}
                      {candidate.supersedesCanonId && (
                        <p className="dock-note">
                          {project.candidates.find((item) => item.id === candidate.supersedesCanonId)?.title || "이전 설정"}
                          {"을 대신합니다"}
                        </p>
                      )}
                      {evidenceId === candidate.id && (
                        <div className="cite-list">
                          {candidate.evidence.map((id) => {
                            const hit = spanIndex.get(id);
                            return hit ? <div className="cite" key={id}><Coord>{sourceRef(spanIndex, id)}</Coord><span className="txt">{hit.span.text}</span></div> : null;
                          })}
                        </div>
                      )}
                      <div className="bible-fact-actions">
                        {candidate.evidence.length > 0 && (
                          <button type="button" className="text-command" aria-expanded={evidenceId === candidate.id} onClick={() => setEvidenceId((value) => value === candidate.id ? null : candidate.id)}>
                            {evidenceId === candidate.id ? "근거 접기" : `근거 ${candidate.evidence.length}개`}
                          </button>
                        )}
                        {!readOnly && editingId !== candidate.id && (
                          <>
                            <button type="button" className="text-command" onClick={() => { setEditingId(candidate.id); setEditDraft(candidate.statement); }}>수정</button>
                            <button type="button" className="text-command danger" onClick={() => void retire(candidate)}>폐기</button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </article>
              ))}
            </div>
          )}
        </>
      )}
      {adding && <AddCanonDialog project={project} flash={flash} setProject={setProject} onClose={() => setAdding(false)} />}
    </div>
  );
}

/* ── 물어보기 ─────────────────────────────────────────────────────────── */

function AskPanel({ project, setProject, busy, setBusy, flash, readOnly, onJumpToCitation, currentChapterId }: {
  project: Project;
  setProject: (project: Project) => void;
  busy: string | null;
  setBusy: (value: string | null) => void;
  flash: (message: string, error?: boolean) => void;
  readOnly: boolean;
  onJumpToCitation?: (citation: ContextCitation) => void;
  currentChapterId?: string;
}) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<AskKind | null>(null);
  const [followUpOf, setFollowUpOf] = useState<ContextAnswer | null>(null);
  const [selection, setSelection] = useState<AskSelection | null>(null);
  const [audience, setAudience] = useState<"writer" | "reader">("writer");
  const [through, setThrough] = useState<"current" | "all" | number>("current");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const chapters = visibleChapters(project);
  const currentOrder = chapters.find((chapter) => chapter.id === currentChapterId)?.order;
  const spanIndex = useMemo(() => buildSpanIndex(withAskRetrievalSources(project).sources), [project]);
  const scope = defaultAskScope(through === "current" ? currentOrder : through === "all" ? undefined : through);
  scope.audience = audience;
  if (through === "all") scope.throughChapterOrder = undefined;

  const send = async (question: string, extra: { kind?: AskKind | null; parent?: ContextAnswer | null; selection?: AskSelection | null } = {}) => {
    const text = question.trim();
    if (text.length < 2 || busy) return;
    const parent = extra.parent === undefined ? followUpOf : extra.parent;
    const picked = extra.selection === undefined ? selection : extra.selection;
    const askKind = extra.kind === undefined ? kind : extra.kind;
    setBusy("근거 찾는 중");
    try {
      const { answer } = await client.ask(project.id, text, {
        threadId: parent?.threadId,
        parentAnswerId: parent?.id,
        scope,
        currentChapterId,
        kind: askKind ?? undefined,
        selection: picked ?? undefined,
      });
      setProject({ ...project, answers: [answer, ...project.answers] });
      setQ("");
      setSelection(null);
      // Stay in the thread so the next question can say "그 사람", "거기서" and so on.
      setFollowUpOf(answer);
    } catch (e) {
      flash((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  // "이 부분 물어보기" from the editor selection tools.
  useEffect(() => {
    const apply = (detail: AskRequestDetail | null) => {
      if (!detail?.selection) return;
      setSelection(detail.selection);
      setKind(detail.kind ?? "scene");
      setFollowUpOf(null);
      if (detail.question) setQ(detail.question);
      window.requestAnimationFrame(() => inputRef.current?.focus());
    };
    apply(takePendingAsk());
    const onRequest = () => apply(takePendingAsk());
    window.addEventListener(ASK_REQUEST_EVENT, onRequest);
    return () => window.removeEventListener(ASK_REQUEST_EVENT, onRequest);
  }, []);

  const sortedAnswers = project.answers.slice().sort((left, right) => Number(Boolean(right.pinned)) - Number(Boolean(left.pinned)) || right.createdAt - left.createdAt);
  const asking = busy === "근거 찾는 중";
  const kindMeta = kind ? ASK_KINDS.find((item) => item.kind === kind) : null;
  const placeholder = selection
    ? "고른 문단에 대해 물어보세요. 예: 앞 회차 설정과 어긋나지 않아?"
    : followUpOf
      ? "이어서 물어보세요. 예: 그 사람은 언제 그걸 알게 됐어?"
      : kindMeta ? `예: ${kindMeta.example}` : "예: 아르노는 세리아가 회귀한 걸 알고 있어?";

  return (
    <div className="dock-panel">
      <Head title="물어보기" desc="쓴 원고와 확인한 설정 안에서만 답하고, 판정과 근거를 함께 보여 줍니다. 새 설정을 지어내지 않습니다." />
      {readOnly ? (
        <p className="dock-note">보기 권한에서는 질문할 수 없습니다. 이전 답변만 볼 수 있습니다.</p>
      ) : (
        <form className="ask-composer" onSubmit={(event) => { event.preventDefault(); void send(q); }} data-track-area="ask-composer">
          <div className="ask-kinds" role="radiogroup" aria-label="질문 유형">
            {ASK_KINDS.map((item) => (
              <button
                key={item.kind}
                type="button"
                role="radio"
                aria-checked={kind === item.kind}
                className="ask-kind"
                title={item.hint}
                data-testid={`ask-kind-${item.kind}`}
                onClick={() => {
                  setKind((current) => (current === item.kind ? null : item.kind));
                  inputRef.current?.focus();
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
          {(followUpOf || selection) && (
            <div className="ask-context" data-testid="ask-context">
              {selection && (
                <span className="ask-context-chip">
                  <b>고른 문단</b> {chapters.find((chapter) => chapter.id === selection.chapterId)?.title || ""} · “{selection.text.slice(0, 40)}{selection.text.length > 40 ? "…" : ""}”
                  <button type="button" className="icon-command" aria-label="고른 문단 빼기" onClick={() => setSelection(null)}><Icon name="close" /></button>
                </span>
              )}
              {followUpOf && (
                <span className="ask-context-chip">
                  <b>이어서 묻는 중</b> {followUpOf.question.slice(0, 40)}{followUpOf.question.length > 40 ? "…" : ""}
                  <button type="button" className="icon-command" aria-label="새 질문으로 시작" data-testid="ask-new-thread" onClick={() => setFollowUpOf(null)}><Icon name="close" /></button>
                </span>
              )}
            </div>
          )}
          <textarea
            ref={inputRef}
            className="ask-input"
            rows={2}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.shiftKey || !shouldSubmitOnEnter(e)) return;
              e.preventDefault();
              void send(q);
            }}
            placeholder={placeholder}
            aria-label="질문"
            data-track-ignore
          />
          <div className="ask-composer-foot">
            <select className="field field-sm" value={through === "current" || through === "all" ? through : String(through)} onChange={(event) => {
              const value = event.target.value;
              setThrough(value === "current" || value === "all" ? value : Number(value));
            }} aria-label="질문 범위" title="어느 회차까지의 원고를 근거로 쓸지 고릅니다. 앞 회차를 물을 때 뒤 회차 내용이 섞이지 않게 합니다.">
              <option value="current">지금 회차까지</option>
              <option value="all">전체 회차</option>
              {chapters.map((chapter) => (
                <option key={chapter.id} value={chapter.order}>{chapter.title}까지</option>
              ))}
            </select>
            <select className="field field-sm" value={audience} onChange={(event) => setAudience(event.target.value as "writer" | "reader")} aria-label="답변 대상" title="독자 시점은 '공개' 상태인 회차만 근거로 씁니다">
              <option value="writer">작가 시점</option>
              <option value="reader">독자 시점(공개 회차만)</option>
            </select>
            <button type="submit" className="btn btn-sm btn-primary" disabled={!!busy || q.trim().length < 2} data-testid="ask-submit">
              {asking ? <span className="spinner" /> : null}
              {followUpOf ? "이어서 묻기" : "물어보기"}
            </button>
          </div>
        </form>
      )}
      {sortedAnswers.length === 0 ? (
        !readOnly && (
          <div className="ask-examples" aria-label="질문 예시">
            <span className="label">이렇게 물어보세요</span>
            {ASK_KINDS.filter((item) => item.kind !== "scene").map((item) => (
              <button
                key={item.kind}
                type="button"
                className="example-chip"
                onClick={() => { setKind(item.kind); setQ(item.example); inputRef.current?.focus(); }}
                disabled={!!busy}
              >
                <b>{item.label}</b> {item.example}
              </button>
            ))}
          </div>
        )
      ) : (
        <div className="answer-list">
          {sortedAnswers.map((a) => (
            <AnswerCard
              key={a.id}
              a={a}
              spanIndex={spanIndex}
              readOnly={readOnly}
              busy={Boolean(busy)}
              chapterTitle={(chapterId) => chapters.find((chapter) => chapter.id === chapterId)?.title}
              onJumpToCitation={(citation) => {
                track("ask.citation_opened", { kind: a.kind, citationKind: citation.kind });
                onJumpToCitation?.(citation);
              }}
              onFollowUp={() => { setFollowUpOf(a); setSelection(null); setQ(""); inputRef.current?.focus(); }}
              onSuggested={(question) => {
                track("ask.followup_suggestion_used", { kind: a.kind });
                void send(question, { parent: a, selection: null, kind: null });
              }}
              onCopy={() => void navigator.clipboard.writeText(stripInlineMarkdown(writerText(a.answer))).then(() => flash("답변을 복사했습니다."))}
              onPin={() => void client.pinAnswer(project.id, a.id, !a.pinned).then((response) => {
                setProject({ ...project, answers: project.answers.map((item) => item.id === a.id ? response.answer : item) });
              }).catch((error) => flash((error as Error).message, true))}
              onFeedback={(value) => void client.answerFeedback(project.id, a.id, a.feedback === value ? null : value).then((response) => {
                setProject({ ...project, answers: project.answers.map((item) => item.id === a.id ? response.answer : item) });
                if (a.feedback !== value) flash(value === "helpful" ? "도움이 됐다고 기록했습니다." : "아쉬웠다고 기록했습니다. 더 나아지게 하겠습니다.");
              }).catch((error) => flash((error as Error).message, true))}
              onSaveCanon={() => void client.createCanon(project.id, {
                title: a.question.slice(0, 40),
                statement: stripInlineMarkdown(writerText(a.conclusion || a.answer)).replace(/\s+/g, " ").slice(0, 220),
              })
                .then((response) => { setProject(response.project); flash("답변을 설정집에 저장했습니다."); })
                .catch((error) => flash((error as Error).message, true))}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function VerdictBadge({ verdict, grounded }: { verdict?: AskVerdict; grounded?: boolean }) {
  const value: AskVerdict = verdict ?? (grounded === false ? "unknown" : "confirmed");
  return <span className={`verdict verdict-${value}`} data-testid="ask-verdict">{ASK_VERDICT_LABEL[value]}</span>;
}

function AnswerCard({
  a, spanIndex, readOnly, busy, chapterTitle, onJumpToCitation, onFollowUp, onSuggested, onCopy, onPin, onFeedback, onSaveCanon,
}: {
  a: ContextAnswer;
  spanIndex: ReturnType<typeof buildSpanIndex>;
  readOnly: boolean;
  busy: boolean;
  chapterTitle: (chapterId: string) => string | undefined;
  onJumpToCitation?: (citation: ContextCitation) => void;
  onFollowUp?: () => void;
  onSuggested?: (question: string) => void;
  onCopy?: () => void;
  onPin?: () => void;
  onFeedback?: (value: "helpful" | "unhelpful") => void;
  onSaveCanon?: () => void;
}) {
  const [citesOpen, setCitesOpen] = useState(false);
  const structured = Boolean(a.conclusion);
  const citationById = new Map(a.citations.map((citation) => [citation.id, citation]));
  const label = (citation: ContextCitation) => {
    if (citation.kind === "canon") return "설정";
    if (citation.id === "overview") return "개요";
    if (spanIndex.has(citation.id)) return sourceRef(spanIndex, citation.id);
    return isReadableCitationRef(citation.ref) ? citation.ref : "원문";
  };
  return (
    <article className={`answer-card ${a.pinned ? "pinned" : ""}`} data-testid="answer-card">
      <header className="answer-card-head">
        <div className="answer-card-titles">
          {a.kind && <span className="answer-kind">{ASK_KIND_LABEL[a.kind]}</span>}
          <h3 className="answer-title">{a.question}</h3>
        </div>
        <ProviderTag fallback={a.fallback} />
      </header>
      {a.selection && (
        <blockquote className="answer-selection">
          <span>{chapterTitle(a.selection.chapterId) || "고른 문단"}</span> {a.selection.text.slice(0, 120)}{a.selection.text.length > 120 ? "…" : ""}
        </blockquote>
      )}
      <div className="answer-flags">
        <VerdictBadge verdict={a.verdict} grounded={a.grounded} />
        {a.stale && <span className="badge">원고가 바뀌기 전 답변</span>}
        {a.pinned && <span className="badge">고정됨</span>}
        {a.parentAnswerId && <span className="badge">이어서 물음</span>}
      </div>

      {structured ? (
        <>
          <p className="answer-conclusion" data-testid="ask-conclusion">{writerText(a.conclusion)}</p>
          {(a.items?.length ?? 0) > 0 && (
            <ol className="answer-items">
              {a.items!.map((item, index) => (
                <li key={index} className="answer-item">
                  <div className="answer-item-text">
                    {item.label && <span className="answer-item-label">{item.label}</span>}
                    <span>{writerText(item.text)}</span>
                  </div>
                  <div className="answer-item-cites">
                    {item.citationIds.map((id) => citationById.get(id)).filter((citation): citation is ContextCitation => Boolean(citation)).map((citation) => (
                      <button
                        key={citation.id}
                        type="button"
                        className="cite-pill"
                        onClick={() => onJumpToCitation?.(citation)}
                        title={citation.text.slice(0, 160)}
                        data-testid="ask-item-cite"
                      >
                        {label(citation)}
                      </button>
                    ))}
                  </div>
                </li>
              ))}
            </ol>
          )}
          {(a.gaps?.length ?? 0) > 0 && (
            <div className="answer-gaps" data-testid="ask-gaps">
              <span className="answer-gaps-title">원고에 없는 것</span>
              <ul>{a.gaps!.map((gap, index) => <li key={index}>{writerText(gap)}</li>)}</ul>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="answer"><AskAnswerBody text={writerText(a.answer)} /></div>
          {a.uncertainty && <p className="uncertain"><AskSpans spans={parseAskSpans(writerText(a.uncertainty))} /></p>}
        </>
      )}

      {a.citations.length > 0 && (
        <div className="answer-cites">
          <button type="button" className="text-command" aria-expanded={citesOpen} onClick={() => setCitesOpen((value) => !value)}>
            {citesOpen ? "근거 원문 접기" : `근거 원문 ${a.citations.length}개 보기`}
          </button>
          {citesOpen && (
            <div className="cite-list">
              {a.citations.map((c, i) => (
                <button type="button" className="cite cite-jump" key={i} onClick={() => onJumpToCitation?.(c)} title="원고에서 이 위치 보기">
                  <Coord>{label(c)}</Coord>
                  <span className="txt">{c.text}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {!readOnly && (a.followUps?.length ?? 0) > 0 && (
        <div className="answer-followups" aria-label="이어서 물어볼 질문">
          {a.followUps!.map((question) => (
            <button key={question} type="button" className="followup-chip" disabled={busy} onClick={() => onSuggested?.(question)} data-testid="ask-followup">
              {question}
            </button>
          ))}
        </div>
      )}

      <footer className="answer-actions">
        {!readOnly && <button type="button" className="btn btn-sm btn-ghost" onClick={onFollowUp}>이어서 묻기</button>}
        <button type="button" className="btn btn-sm btn-ghost" onClick={onCopy}>복사</button>
        {!readOnly && (
          <span className="answer-feedback" role="group" aria-label="이 답변이 도움이 됐나요">
            <button type="button" className="btn btn-sm btn-ghost" aria-pressed={a.feedback === "helpful"} onClick={() => onFeedback?.("helpful")} data-testid="ask-helpful">도움 됨</button>
            <button type="button" className="btn btn-sm btn-ghost" aria-pressed={a.feedback === "unhelpful"} onClick={() => onFeedback?.("unhelpful")} data-testid="ask-unhelpful">아쉬움</button>
          </span>
        )}
        {!readOnly && (
          <Menu
            ariaLabel="답변 더보기"
            triggerClassName="icon-command"
            items={[
              { label: a.pinned ? "고정 해제" : "맨 위에 고정", onSelect: () => onPin?.() },
              { label: "설정집에 저장", onSelect: () => onSaveCanon?.() },
            ]}
          >
            <Icon name="more" />
          </Menu>
        )}
      </footer>
    </article>
  );
}

/* ── 점검 ────────────────────────────────────────────────────────────── */

function ReviewPanel({ project, setProject, busy, setBusy, flash, draft, readOnly, onJumpToCitation }: {
  project: Project;
  setProject: (project: Project) => void;
  busy: string | null;
  setBusy: (value: string | null) => void;
  flash: (message: string, error?: boolean) => void;
  draft: LiveDraft | null;
  readOnly: boolean;
  onJumpToCitation?: (citation: ContextCitation) => void;
}) {
  const confirm = useConfirm();
  const [label, setLabel] = useState(draft?.title || "");
  const [text, setText] = useState(draft?.content || "");
  const [pasteOpen, setPasteOpen] = useState(false);
  const [job, setJob] = useState<ReviewJob | null>(null);
  const [coverageMeta, setCoverageMeta] = useState({ approved: 0, revalidation: 0 });

  useEffect(() => {
    if (!pasteOpen && draft) {
      setLabel(draft.title);
      setText(draft.content);
    }
  }, [draft, pasteOpen]);

  const run = async () => {
    if (text.trim().length < 10) return;
    setBusy("초안 점검 중");
    try {
      const response = await client.startReviewJob(project.id, {
        chapterId: pasteOpen ? undefined : draft?.chapterId,
        draftLabel: label.trim() || draft?.title || "초안",
        draft: text.trim(),
      });
      setJob(response.job);
      setCoverageMeta({ approved: response.approvedCanonCount, revalidation: response.revalidationExcludedCount });
      if (response.job.review) {
        setProject({ ...project, reviews: [response.job.review, ...project.reviews] });
      }
      const coverage = response.job.coverage;
      if (response.job.status === "completed") {
        flash(`점검을 마쳤습니다. ${coverage.reviewedCharacters.toLocaleString("ko-KR")}자를 확인했습니다.`);
      } else {
        flash(`점검이 일부만 끝났습니다. ${coverage.reviewedCharacters.toLocaleString("ko-KR")} / ${coverage.totalCharacters.toLocaleString("ko-KR")}자`, true);
      }
    } catch (e) {
      flash((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  const removeReview = async (review: DraftReview) => {
    const ok = await confirm({
      title: "이 점검 결과를 지울까요?",
      body: `'${review.draftLabel}' 점검 결과와 남은 의견이 목록에서 사라집니다. 원고는 바뀌지 않습니다.`,
      confirmLabel: "지우기",
      danger: true,
    });
    if (!ok) return;
    try {
      await client.deleteReview(project.id, review.id);
      setProject({ ...project, reviews: project.reviews.filter((item) => item.id !== review.id) });
    } catch (error) {
      flash((error as Error).message, true);
    }
  };

  const reviewing = busy === "초안 점검 중";
  return (
    <div className="dock-panel">
      <Head title={FE15.reviewContinuity} desc="확인한 설정과 앞 회차를 기준으로 이 회차의 앞뒤가 맞는지 살핍니다. 맞춤법 검사는 하지 않습니다." />
      {readOnly ? (
        <p className="dock-note">보기 권한에서는 점검을 실행할 수 없습니다. 이전 결과만 볼 수 있습니다.</p>
      ) : (
        <section className="review-run">
          {pasteOpen ? (
            <div className="form-stack">
              <div className="field-group">
                <label className="label" htmlFor="review-draft-label">초안 이름 <span className="muted">(선택)</span></label>
                <input id="review-draft-label" className="field" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="예: 12화 초안" />
              </div>
              <div className="field-group">
                <label className="label" htmlFor="review-draft-text">점검할 초안</label>
                <textarea id="review-draft-text" className="field review-editor" value={text} onChange={(e) => setText(e.target.value)} placeholder="원고에 넣기 전 초안을 붙여넣으세요." />
              </div>
            </div>
          ) : (
            <p className="review-target">
              {draft?.title ? <><strong>{draft.title}</strong> <span className="muted num">{draft.content.length.toLocaleString("ko-KR")}자</span></> : "점검할 회차가 없습니다."}
            </p>
          )}
          <div className="btn-row">
            <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={!!busy || text.trim().length < 10}>
              {reviewing ? <span className="spinner" /> : null}
              {pasteOpen ? "초안 점검하기" : "이 회차 점검하기"}
            </button>
            <button type="button" className="text-command" onClick={() => setPasteOpen((value) => !value)}>{pasteOpen ? "지금 회차로 돌아가기" : "다른 초안 붙여넣기"}</button>
          </div>
        </section>
      )}
      {job && (
        <div className="review-coverage" data-testid="review-coverage" role="status">
          <strong className="num">{job.coverage.reviewedCharacters.toLocaleString("ko-KR")} / {job.coverage.totalCharacters.toLocaleString("ko-KR")}자 확인</strong>
          <span>확인한 설정 {coverageMeta.approved}개 기준{coverageMeta.revalidation ? ` · 재확인 필요 ${coverageMeta.revalidation}개 제외` : ""}</span>
          {job.status !== "completed" && <span className="danger-text">일부 구간 실패{job.coverage.failedRanges.length ? ` ${job.coverage.failedRanges.length}곳` : ""}</span>}
        </div>
      )}
      {project.reviews.length === 0 && !job ? (
        <div className="panel-empty">
          <strong>아직 점검 결과가 없습니다</strong>
          <p>점검 의견이 하나도 없다면 확인한 설정과 뚜렷하게 부딪히는 곳이 없다는 뜻입니다. 문장 다듬기는 원고에서 문장을 선택해 실행합니다.</p>
        </div>
      ) : (
        project.reviews.map((r) => (
          <ReviewCard
            key={r.id}
            r={r}
            readOnly={readOnly}
            onJump={onJumpToCitation}
            onDismissIssue={(issueId) => {
              void client.patchReviewIssue(project.id, { reviewId: r.id, issueId, resolution: "ignored" })
                .then(() => setProject({
                  ...project,
                  reviews: project.reviews.map((item) => item.id === r.id
                    ? { ...item, issues: item.issues.map((issue) => issue.id === issueId ? { ...issue, resolution: "ignored" as const } : issue) }
                    : item),
                }))
                .catch((error) => flash((error as Error).message, true));
            }}
            onRemove={() => void removeReview(r)}
          />
        ))
      )}
    </div>
  );
}

function AskSpans({ spans }: { spans: AskSpan[] }) {
  return (
    <>
      {spans.map((span, index) => {
        if (span.type === "strong") return <strong key={index}>{span.text}</strong>;
        if (span.type === "em") return <em key={index}>{span.text}</em>;
        if (span.type === "code") return <code key={index}>{span.text}</code>;
        return <span key={index}>{span.text}</span>;
      })}
    </>
  );
}

function AskAnswerBody({ text }: { text: string }) {
  const blocks = formatAskAnswer(text);
  if (blocks.length === 0) return null;
  return (
    <>
      {blocks.map((block, index) => {
        if (block.type === "heading") return <h4 key={index}>{block.text}</h4>;
        if (block.type === "list") {
          const items = block.items.map((item, itemIndex) => (
            <li key={itemIndex}><AskSpans spans={item} /></li>
          ));
          return block.ordered ? <ol key={index}>{items}</ol> : <ul key={index}>{items}</ul>;
        }
        return <p key={index}><AskSpans spans={block.spans} /></p>;
      })}
    </>
  );
}

const SEVERITY_LABEL = { critical: "꼭 확인", warning: "주의", info: "참고" } as const;

function ReviewCard({
  r,
  readOnly,
  onJump,
  onDismissIssue,
  onRemove,
}: {
  r: DraftReview;
  readOnly: boolean;
  onJump?: (citation: ContextCitation) => void;
  onDismissIssue: (issueId: string) => void;
  onRemove: () => void;
}) {
  const [issueFilter, setIssueFilter] = useState<"all" | ReviewCategory>("all");
  const open = r.issues.filter(isOpenReviewIssue);
  const categoryCounts = open.reduce<Partial<Record<ReviewCategory, number>>>((acc, issue) => {
    acc[issue.category] = (acc[issue.category] || 0) + 1;
    return acc;
  }, {});
  const categories = (Object.keys(REVIEW_CATEGORY_LABEL) as ReviewCategory[]).filter((category) => categoryCounts[category]);
  const shown = open.filter((issue) => issueFilter === "all" || issue.category === issueFilter);
  return (
    <article className="review-card">
      <header className="review-card-head">
        <div>
          <h3>{r.draftLabel}</h3>
          <span className="muted">{formatShortDate(r.createdAt)} · 의견 {open.length}개</span>
        </div>
        <ProviderTag fallback={r.fallback} />
      </header>
      {r.summary && <p className="review-summary"><AskSpans spans={parseAskSpans(writerText(r.summary))} /></p>}
      {r.coverage && r.coverage.reviewedCharacters !== r.coverage.totalCharacters && (
        <p className="uncertain">{r.coverage.reviewedCharacters.toLocaleString("ko-KR")} / {r.coverage.totalCharacters.toLocaleString("ko-KR")}자만 확인했습니다. 나머지 구간은 다시 점검하세요.</p>
      )}
      {categories.length > 1 && (
        <div className="issue-filter-bar">
          <div className="segmented-control" aria-label="점검 필터">
            <button type="button" aria-pressed={issueFilter === "all"} onClick={() => setIssueFilter("all")}>전체 <span className="num">{open.length}</span></button>
            {categories.map((category) => (
              <button key={category} type="button" aria-pressed={issueFilter === category} onClick={() => setIssueFilter(category)}>
                {REVIEW_CATEGORY_LABEL[category]} <span className="num">{categoryCounts[category]}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {shown.length > 0 && (
        <ul className="review-issues">
          {shown.map((i) => (
            <li className={`review-issue sev-${i.severity}`} key={i.id}>
              <div className="review-issue-head">
                <span className={`sev ${i.severity}`}><span className="tick" />{SEVERITY_LABEL[i.severity] || "참고"}</span>
                <span className="badge">{REVIEW_CATEGORY_LABEL[i.category]}</span>
              </div>
              <strong className="review-issue-title">{stripInlineMarkdown(writerText(i.title))}</strong>
              <p className="review-issue-detail"><AskSpans spans={parseAskSpans(writerText(i.detail))} /></p>
              {i.excerpt && (
                <button type="button" className="review-excerpt cite-jump" title="원고에서 이 문장 보기" onClick={() => onJump?.({
                  ref: i.excerpt as string,
                  kind: "source",
                  id: r.chapterId || "",
                  text: i.excerpt as string,
                  chapterId: r.chapterId || i.chapterId,
                  start: i.start,
                  end: i.end,
                })}>
                  {i.excerpt}
                </button>
              )}
              {i.suggestion && <p className="review-suggestion"><b>제안</b> {writerText(i.suggestion)}</p>}
              {!readOnly && (
                <div className="review-issue-actions">
                  <button type="button" className="text-command" onClick={() => onDismissIssue(i.id)}>이 의견 숨기기</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {open.length === 0 && <p className="dock-note">남은 점검 의견이 없습니다.</p>}
      {!readOnly && (
        <footer className="review-card-foot">
          <button type="button" className="text-command danger" onClick={onRemove}>이 결과 지우기</button>
        </footer>
      )}
    </article>
  );
}

/* ── 작품 개요 ────────────────────────────────────────────────────────── */

function OverviewPanel({ project, setProject, busy, setBusy, flash, readOnly, onDirtyChange }: {
  project: Project;
  setProject: (project: Project) => void;
  busy: string | null;
  setBusy: (value: string | null) => void;
  flash: (message: string, error?: boolean) => void;
  readOnly: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const initial = project.creationMode === "manuscript" && project.overviewStatus === "suggested" && project.overviewSuggestion
    ? project.overviewSuggestion
    : project;
  const [title, setTitle] = useState(initial.title);
  const [genre, setGenre] = useState(initial.genre);
  const [logline, setLogline] = useState(initial.logline);
  const [premise, setPremise] = useState(initial.premise);
  const [toneTags, setToneTags] = useState(initial.toneTags.join(", "));
  const [characters, setCharacters] = useState(initial.characters);
  const [episodeSeeds, setEpisodeSeeds] = useState(initial.episodeSeeds);
  const [styleGuideText, setStyleGuideText] = useState((project.styleGuide || []).join("\n"));
  const titleCandidates = project.overviewSuggestion?.titleCandidates || [];
  const savedSnapshot = JSON.stringify({
    title: project.title,
    genre: project.genre,
    logline: project.logline,
    premise: project.premise,
    toneTags: project.toneTags.join(", "),
    characters: project.characters,
    episodeSeeds: project.episodeSeeds,
    styleGuide: (project.styleGuide || []).join("\n"),
  });
  const currentSnapshot = JSON.stringify({ title, genre, logline, premise, toneTags, characters, episodeSeeds, styleGuide: styleGuideText });
  const dirty = currentSnapshot !== savedSnapshot;
  useEffect(() => { onDirtyChange?.(dirty); return () => onDirtyChange?.(false); }, [dirty, onDirtyChange]);

  const staleSuggestion = Boolean(project.overviewSuggestion?.sourceChapters.some((source) => {
    const chapter = project.manuscripts.find((candidate) => candidate.id === source.chapterId);
    return !chapter || chapter.version !== source.version;
  }));

  const applyValues = (source: Pick<Project, "title" | "genre" | "logline" | "premise" | "toneTags" | "characters" | "episodeSeeds">) => {
    setTitle(source.title);
    setGenre(source.genre);
    setLogline(source.logline);
    setPremise(source.premise);
    setToneTags(source.toneTags.join(", "));
    setCharacters(source.characters);
    setEpisodeSeeds(source.episodeSeeds);
  };

  const resetToSaved = () => {
    applyValues(project);
    setStyleGuideText((project.styleGuide || []).join("\n"));
  };

  const retry = async () => {
    setBusy("개요 제안받는 중");
    setProject({ ...project, overviewStatus: "generating" });
    try {
      const response = await client.suggestOverview(project.id);
      setProject(response.project);
      const suggestion = response.project.overviewSuggestion;
      if (suggestion) applyValues(suggestion);
      if (response.retryable) {
        flash(response.error || "원고가 조금 더 쌓이면 개요를 제안할 수 있습니다.");
      } else {
        flash("원고에서 개요 제안을 만들었습니다. 확인한 뒤 저장하세요.");
      }
    } catch (error) {
      setProject({ ...project, overviewStatus: "failed", overviewSuggestion: undefined });
      flash((error as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    setBusy("개요 저장 중");
    try {
      const response = await client.saveOverview(project.id, {
        title, genre, logline, premise,
        toneTags: toneTags.split(",").map((tag) => tag.trim()).filter(Boolean),
        characters,
        episodeSeeds,
        styleGuide: styleGuideText.split("\n").map((line) => line.trim()).filter(Boolean),
      });
      setProject(response.project);
      flash("작품 개요를 저장했습니다.");
    } catch (error) {
      flash((error as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  const statusLabel = project.overviewStatus === "generating"
    ? "원고에서 개요를 제안하는 중"
    : project.overviewStatus === "suggested"
      ? "개요 제안이 도착했습니다. 확인한 뒤 저장하세요."
      : isOverviewWritten(project)
        ? "작가가 저장한 개요입니다."
        : project.overviewStatus === "failed"
          ? "개요 제안을 만들지 못했습니다."
          : "아직 원고 개요가 없습니다.";
  const canSave = Boolean(title.trim() && logline.trim() && premise.trim());

  return (
    <div className="dock-panel overview-panel">
      <Head title="작품 개요" desc="원고에서 확인되는 작품의 방향입니다. 투고 자료와 AI 도움의 기준이 됩니다." />
      {project.creationMode === "manuscript" && (
        <div className={`overview-status ${project.overviewStatus === "generating" || project.overviewStatus === "suggested" ? project.overviewStatus : isOverviewWritten(project) ? "ready" : project.overviewStatus || "empty"}`} role="status">
          {project.overviewStatus === "generating" && <span className="spinner" />}
          <span>{statusLabel}</span>
          {!readOnly && project.overviewStatus !== "generating" && (
            <button type="button" className="btn btn-sm" onClick={() => void retry()} disabled={!!busy}>
              <Icon name="sparkle" />
              {project.overviewStatus === "empty" ? "개요 제안받기" : "다시 제안받기"}
            </button>
          )}
        </div>
      )}
      {staleSuggestion && <div className="inline-warning">이 제안 뒤에 원고가 수정되었습니다. 다시 제안받으면 최신 원고를 반영합니다.</div>}

      {titleCandidates.length > 1 && (
        <section className="form-section" aria-label="웹소설 제목 후보">
          <header className="form-section-head">
            <h3>제목 후보 <span className="count">{titleCandidates.length}</span></h3>
          </header>
          <p className="dock-note">장르·주인공 역할·도입부 갈등을 서로 다른 각도로 잡았습니다. 누르면 제목 칸에 들어갑니다.</p>
          <div className="title-candidates">
            {titleCandidates.map((candidate) => (
              <button
                key={candidate}
                type="button"
                className="example-chip"
                aria-pressed={title === candidate}
                onClick={() => setTitle(candidate)}
                disabled={readOnly}
              >
                {title === candidate && <Icon name="check" />}
                {candidate}
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="form-section">
        <header className="form-section-head"><h3>기본 정보</h3></header>
        <div className="field-group">
          <label className="label" htmlFor="overview-title">작품 제목</label>
          <input id="overview-title" className="field" value={title} onChange={(event) => setTitle(event.target.value)} disabled={readOnly} aria-label="작품 제목" />
        </div>
        <div className="grid-2">
          <div className="field-group">
            <label className="label" htmlFor="overview-genre">장르</label>
            <input id="overview-genre" className="field" value={genre} onChange={(event) => setGenre(event.target.value)} disabled={readOnly} placeholder="예: 로맨스 판타지" />
          </div>
          <div className="field-group">
            <label className="label" htmlFor="overview-tone">분위기</label>
            <input id="overview-tone" className="field" value={toneTags} onChange={(event) => setToneTags(event.target.value)} disabled={readOnly} placeholder="쉼표로 구분" />
          </div>
        </div>
        <div className="field-group">
          <label className="label" htmlFor="overview-logline">한 줄 소개</label>
          <textarea id="overview-logline" className="field compact-textarea" value={logline} onChange={(event) => setLogline(event.target.value)} disabled={readOnly} />
        </div>
        <div className="field-group">
          <label className="label" htmlFor="overview-premise">작품 전제</label>
          <textarea id="overview-premise" className="field" value={premise} onChange={(event) => setPremise(event.target.value)} disabled={readOnly} />
        </div>
      </section>

      <details className="form-section" open={characters.length <= 4}>
        <summary className="form-section-head">
          <h3>등장인물 <span className="count">{characters.length}</span></h3>
          <Icon name="chevron-down" />
        </summary>
        <div className="form-section-body">
          {characters.length === 0 && <p className="dock-note">아직 정리한 인물이 없습니다.</p>}
          {characters.map((character, index) => (
            <div className="overview-item" key={`character-${index}`}>
              <div className="overview-item-row">
                <input className="field" aria-label={`인물 ${index + 1} 이름`} placeholder="이름" value={character.name} onChange={(event) => setCharacters((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value } : item))} disabled={readOnly} />
                <input className="field" aria-label={`인물 ${index + 1} 역할`} placeholder="역할 (예: 주인공)" value={character.role} onChange={(event) => setCharacters((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, role: event.target.value } : item))} disabled={readOnly} />
                {!readOnly && (
                  <button type="button" className="icon-command danger" aria-label={`인물 ${index + 1} 삭제`} title="인물 삭제" onClick={() => setCharacters((items) => items.filter((_, itemIndex) => itemIndex !== index))}>
                    <Icon name="close" />
                  </button>
                )}
              </div>
              <textarea className="field compact-textarea" aria-label={`인물 ${index + 1} 설명`} placeholder="성격·목표·비밀" value={character.note} onChange={(event) => setCharacters((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, note: event.target.value } : item))} disabled={readOnly} />
              <textarea className="field compact-textarea" aria-label={`인물 ${index + 1} 대표 대사`} value={(character.voiceSamples || []).join("\n")} onChange={(event) => setCharacters((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, voiceSamples: event.target.value.split("\n").map((line) => line.trim()).filter(Boolean) } : item))} placeholder="대표 대사 (줄마다 하나, 말투 다듬기에 씁니다)" disabled={readOnly} />
            </div>
          ))}
          {!readOnly && <button type="button" className="btn btn-sm overview-add" onClick={() => setCharacters((items) => items.concat({ name: "", role: "", note: "" }))}><Icon name="plus" />인물 추가</button>}
        </div>
      </details>

      <details className="form-section" open={episodeSeeds.length <= 4}>
        <summary className="form-section-head">
          <h3>회차별 요약 <span className="count">{episodeSeeds.length}</span></h3>
          <Icon name="chevron-down" />
        </summary>
        <div className="form-section-body">
          {episodeSeeds.length === 0 && <p className="dock-note">아직 회차 요약이 없습니다.</p>}
          {episodeSeeds.map((episode, index) => (
            <div className="overview-item" key={`episode-${index}`}>
              <div className="overview-item-row">
                <input className="field field-no" aria-label={`${index + 1}화 번호`} inputMode="numeric" value={episode.no} onChange={(event) => setEpisodeSeeds((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, no: Number(event.target.value) || item.no } : item))} disabled={readOnly} />
                <input className="field" aria-label={`${index + 1}화 제목`} placeholder="회차 제목" value={episode.title} onChange={(event) => setEpisodeSeeds((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, title: event.target.value } : item))} disabled={readOnly} />
                {!readOnly && (
                  <button type="button" className="icon-command danger" aria-label={`${index + 1}화 요약 삭제`} title="요약 삭제" onClick={() => setEpisodeSeeds((items) => items.filter((_, itemIndex) => itemIndex !== index))}>
                    <Icon name="close" />
                  </button>
                )}
              </div>
              <textarea className="field compact-textarea" aria-label={`${index + 1}화 요약`} placeholder="이 회차에서 일어나는 일" value={episode.beat} onChange={(event) => setEpisodeSeeds((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, beat: event.target.value } : item))} disabled={readOnly} />
            </div>
          ))}
          {!readOnly && <button type="button" className="btn btn-sm overview-add" onClick={() => setEpisodeSeeds((items) => items.concat({ no: items.length + 1, title: "", beat: "" }))}><Icon name="plus" />회차 요약 추가</button>}
        </div>
      </details>

      <details className="form-section" open={Boolean(styleGuideText.trim())}>
        <summary className="form-section-head">
          <h3>문체 가이드</h3>
          <Icon name="chevron-down" />
        </summary>
        <div className="form-section-body">
          <textarea className="field compact-textarea" aria-label="작가 문체 가이드" value={styleGuideText} onChange={(event) => setStyleGuideText(event.target.value)} placeholder="줄마다 규칙 하나. 예: 대사는 짧게 끊는다." disabled={readOnly} />
          <p className="dock-note">여기 적은 규칙은 모든 문장 다듬기에 함께 적용됩니다.</p>
        </div>
      </details>

      {project.overviewSuggestion && project.overviewSuggestion.logline !== project.logline && (
        <section className="form-section">
          <header className="form-section-head"><h3>제안과 저장본 비교</h3></header>
          <p className="inline-diff"><del>{project.logline}</del> <ins>{project.overviewSuggestion.logline}</ins></p>
          {project.overviewSuggestion.premise !== project.premise && <p className="dock-note">작품 전제도 저장본과 다릅니다.</p>}
        </section>
      )}

      {!readOnly && (
        <div className={`sticky-save ${dirty ? "dirty" : ""}`}>
          {dirty
            ? <span className="sticky-save-note" data-testid="overview-dirty">저장하지 않은 개요가 있습니다.</span>
            : <span className="sticky-save-note muted">저장된 상태입니다.</span>}
          {dirty && <button type="button" className="btn btn-sm btn-ghost" onClick={resetToSaved}>되돌리기</button>}
          <button type="button" className="btn btn-sm btn-primary" onClick={() => void save()} disabled={!!busy || !dirty || !canSave} title={canSave ? undefined : "제목·한 줄 소개·작품 전제를 채워야 저장할 수 있습니다"}>
            {busy === "개요 저장 중" ? <span className="spinner" /> : null}
            개요로 저장
          </button>
        </div>
      )}
    </div>
  );
}

/* ── 자료·설정 메모 ─────────────────────────────────────────────────────── */

export function SourcesDialog({
  project,
  setProject,
  busy,
  setBusy,
  flash,
  readOnly,
  onClose,
  onOpenInbox,
}: {
  project: Project;
  setProject: (project: Project) => void;
  busy: string | null;
  setBusy: (value: string | null) => void;
  flash: (message: string, error?: boolean) => void;
  readOnly: boolean;
  onClose: () => void;
  onOpenInbox: () => void;
}) {
  const [label, setLabel] = useState("");
  const [text, setText] = useState("");
  const sources = project.sources.filter((source) => source.kind !== "manuscript");
  const ingestText = async () => {
    if (text.trim().length < 4) return;
    setBusy("자료 읽는 중");
    try {
      const res = await client.ingestText(project.id, label.trim() || "붙여넣은 자료", text.trim());
      setProject(res.project);
      setText("");
      setLabel("");
      flash(
        res.fallback
          ? `후보 ${res.candidates.length}개를 찾았습니다 (${fallbackNotice(res.fallbackReason)})`
          : `AI가 후보 ${res.candidates.length}개를 찾았습니다`
      );
      if (res.candidates.length > 0) onOpenInbox();
    } catch (e) {
      flash((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog
      title={FE15.addNote}
      description="기획서·세계관 메모·이전 원고를 넣으면 인물과 설정 후보를 찾아 '새로 찾은 설정'에 올립니다."
      size="lg"
      onClose={onClose}
    >
      {!readOnly && (
        <section className="form-section">
          <div className="field-group">
            <label className="label" htmlFor="source-label">자료 이름 <span className="muted">(선택)</span></label>
            <input id="source-label" className="field" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="예: 세계관 메모, 3부 기획서" />
          </div>
          <div className="field-group">
            <label className="label" htmlFor="source-text">내용</label>
            <textarea id="source-text" className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder="작품 설정, 인물, 사건 메모를 그대로 붙여넣으세요." rows={8} />
          </div>
          <div className="btn-row form-actions">
            <button type="button" className="btn btn-primary" onClick={() => void ingestText()} disabled={!!busy || text.trim().length < 4}>
              {busy === "자료 읽는 중" ? <span className="spinner" /> : <Icon name="sparkle" />}
              자료 넣고 설정 찾기
            </button>
          </div>
        </section>
      )}
      {!readOnly && (
        <details className="form-section">
          <summary className="form-section-head">
            <h3>파일로 자료 올리기</h3>
            <Icon name="chevron-down" />
          </summary>
          <div className="form-section-body">
            <BatchImporter project={project} setProject={setProject} destination="sources" readOnly={readOnly} flash={flash} onCandidatesFound={onOpenInbox} embedded />
          </div>
        </details>
      )}
      <section className="form-section">
        <header className="form-section-head"><h3>넣은 자료 <span className="count">{sources.length}</span></h3></header>
        {sources.length === 0 ? <p className="dock-note">아직 넣은 자료가 없습니다. 원고 회차는 여기가 아니라 회차 목록에 있습니다.</p> : (
          <ul className="simple-list">
            {sources.map((s) => (
              <li key={s.id}>
                <div className="simple-list-main">
                  <strong>{s.label}</strong>
                  <span className="muted">문장 {s.spans.length.toLocaleString("ko-KR")}개 · {s.text.length.toLocaleString("ko-KR")}자 · {formatShortDate(s.createdAt)}</span>
                </div>
                <span className="badge">{SOURCE_KIND_LABEL[s.kind] || s.kind}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Dialog>
  );
}

/* ── 투고 자료 ───────────────────────────────────────────────────────── */

const EXPORT_STEPS = ["목적", "회차", "포함 항목", "확인", "내려받기"];

export function ExportDialog({ project, flash, onClose }: {
  project: Project;
  flash: (message: string, error?: boolean) => void;
  onClose: () => void;
}) {
  const chapters = visibleChapters(project);
  const unverified = project.candidates.filter((c) => c.status === "needs_revalidation" || c.status === "pending").length;
  const [step, setStep] = useState(0);
  const [purpose, setPurpose] = useState<ExportPreset>("contest");
  const [chapterMode, setChapterMode] = useState<"all" | "firstN" | "pick">("all");
  const [firstN, setFirstN] = useState(Math.min(3, Math.max(1, chapters.length)));
  const [selected, setSelected] = useState<string[]>(chapters.map((chapter) => chapter.id));
  const [include, setInclude] = useState<ExportInclude>(PRESET_INCLUDE.contest);
  const [includeUnverified, setIncludeUnverified] = useState(false);
  const [busy, setBusy] = useState(false);
  const choosePurpose = (preset: ExportPreset) => {
    setPurpose(preset);
    setInclude(PRESET_INCLUDE[preset]);
    if (preset === "backup") setIncludeUnverified(true);
  };
  const chosenIds = chapterMode === "all"
    ? chapters.map((chapter) => chapter.id)
    : chapterMode === "firstN"
      ? chapters.slice(0, Math.max(1, firstN)).map((chapter) => chapter.id)
      : selected;
  const chosen = chapters.filter((chapter) => chosenIds.includes(chapter.id));
  const totalChars = chosen.reduce((sum, chapter) => sum + (typeof chapter.content === "string" ? chapter.content.length : chapter.characterCount || 0), 0);
  const toggle = (id: string) => setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : current.concat(id));
  const includedLabels = (Object.keys(INCLUDE_LABEL) as (keyof ExportInclude)[]).filter((key) => include[key]).map((key) => INCLUDE_LABEL[key]);
  const download = async (format: "docx" | "md" | "json") => {
    setBusy(true);
    try {
      await client.createExport(project.id, {
        format: purpose === "backup" ? "json" : format,
        preset: purpose,
        include,
        manuscripts: include.manuscripts,
        chapterIds: chosenIds,
        firstN: chapterMode === "firstN" ? firstN : undefined,
        includeUnverifiedCanon: includeUnverified,
        jsonBackup: purpose === "backup" || format === "json",
      });
      flash("내려받기를 시작했습니다.");
    } catch (error) {
      const err = error as Error & { status?: number; unverifiedCount?: number };
      if (err.status === 409) {
        flash("확인하지 않은 설정이 있습니다. 포함할지 고른 뒤 다시 내려받으세요.", true);
        setStep(2);
      } else {
        flash(err.message, true);
      }
    } finally {
      setBusy(false);
    }
  };
  const canNext = step !== 1 || chosenIds.length > 0;
  return (
    <Dialog
      title={FE15.submissionPack}
      description="투고 목적에 맞춰 원고와 개요를 한 파일로 묶습니다."
      size="lg"
      testId="export-wizard"
      onClose={onClose}
      footer={(
        <>
          <span className="dialog-foot-meta">{step + 1} / {EXPORT_STEPS.length} · {EXPORT_STEPS[step]}</span>
          {step > 0 && <button type="button" className="btn" onClick={() => setStep((value) => value - 1)}>이전</button>}
          {step < EXPORT_STEPS.length - 1 && <button type="button" className="btn btn-primary" onClick={() => setStep((value) => value + 1)} disabled={!canNext}>다음</button>}
        </>
      )}
    >
      <ol className="stepper" aria-label="진행 단계">
        {EXPORT_STEPS.map((name, index) => (
          <li key={name} data-state={index < step ? "done" : index === step ? "current" : "todo"} aria-current={index === step ? "step" : undefined}>
            <span className="stepper-dot">{index < step ? <Icon name="check" size={12} /> : index + 1}</span>
            <span className="stepper-label">{name}</span>
          </li>
        ))}
      </ol>
      {step === 0 && (
        <div className="choice-grid" data-testid="export-purpose">
          {(Object.keys(PRESET_LABEL) as ExportPreset[]).map((preset) => (
            <button
              key={preset}
              type="button"
              className="choice-card"
              aria-pressed={purpose === preset}
              onClick={() => choosePurpose(preset)}
            >
              <strong>{PRESET_LABEL[preset]}</strong>
              <span>
                {preset === "backup"
                  ? "모든 원고와 설정을 다른 기기로 옮길 수 있는 백업 파일"
                  : (Object.keys(INCLUDE_LABEL) as (keyof ExportInclude)[]).filter((key) => PRESET_INCLUDE[preset][key]).map((key) => INCLUDE_LABEL[key]).join(" · ")}
              </span>
            </button>
          ))}
        </div>
      )}
      {step === 1 && (
        <div className="form-stack">
          <div className="segmented-control" aria-label="회차 범위">
            <button type="button" aria-pressed={chapterMode === "all"} onClick={() => setChapterMode("all")}>전체 {chapters.length}화</button>
            <button type="button" aria-pressed={chapterMode === "firstN"} onClick={() => setChapterMode("firstN")}>앞에서부터</button>
            <button type="button" aria-pressed={chapterMode === "pick"} onClick={() => setChapterMode("pick")}>직접 고르기</button>
          </div>
          {chapterMode === "firstN" && (
            <label className="inline-number">
              앞에서부터
              <input className="field" type="number" min={1} max={chapters.length} value={firstN} onChange={(event) => setFirstN(Math.max(1, Math.min(chapters.length, Number(event.target.value) || 1)))} aria-label="첫 회차 수" />
              화까지
            </label>
          )}
          {chapterMode === "pick" && (
            <ul className="check-list">
              {chapters.map((chapter) => (
                <li key={chapter.id}>
                  <label className="check-row">
                    <input type="checkbox" checked={selected.includes(chapter.id)} onChange={() => toggle(chapter.id)} />
                    <span>{chapter.title}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <p className="dock-note">{chosenIds.length}개 회차 · {totalChars.toLocaleString("ko-KR")}자</p>
        </div>
      )}
      {step === 2 && (
        <ul className="check-list">
          {(Object.keys(INCLUDE_LABEL) as (keyof ExportInclude)[]).map((key) => (
            <li key={key}>
              <label className="check-row">
                <input type="checkbox" checked={include[key]} onChange={(event) => setInclude((current) => ({ ...current, [key]: event.target.checked }))} />
                <span>{INCLUDE_LABEL[key]}</span>
              </label>
            </li>
          ))}
          {unverified > 0 && (
            <li>
              <label className="check-row check-row-warn">
                <input type="checkbox" checked={includeUnverified} onChange={(event) => setIncludeUnverified(event.target.checked)} />
                <span>아직 확인하지 않은 설정 {unverified}개도 넣기</span>
              </label>
            </li>
          )}
        </ul>
      )}
      {step === 3 && (
        <dl className="summary-list">
          <div><dt>목적</dt><dd>{PRESET_LABEL[purpose]}</dd></div>
          <div><dt>회차</dt><dd>{chosen.length}개 · {totalChars.toLocaleString("ko-KR")}자</dd></div>
          <div><dt>포함</dt><dd>{includedLabels.join(" · ") || "없음"}</dd></div>
          <div className="summary-list-wide">
            <dt>회차 목록</dt>
            <dd>
              <ol className="summary-chapters">
                {chosen.map((chapter) => <li key={chapter.id}>{chapter.title}</li>)}
              </ol>
            </dd>
          </div>
        </dl>
      )}
      {step === 4 && (
        <div className="download-block">
          <button type="button" className="btn btn-primary btn-lg" disabled={busy || chosenIds.length === 0} onClick={() => void download(purpose === "backup" ? "json" : "docx")}>
            {busy ? <span className="spinner" /> : <Icon name="upload" style={{ transform: "rotate(180deg)" }} />}
            {purpose === "backup" ? "백업 파일(.json) 내려받기" : "워드 파일(.docx) 내려받기"}
          </button>
          {purpose !== "backup" && <button type="button" className="btn btn-lg" disabled={busy} onClick={() => void download("md")}>마크다운(.md)으로 받기</button>}
          <p className="dock-note">한글 글꼴이 깨지지 않는 워드 파일입니다. 한컴오피스에서도 열 수 있습니다.</p>
        </div>
      )}
    </Dialog>
  );
}
