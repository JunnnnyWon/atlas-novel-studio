"use client";

import type { DockPanel } from "@/lib/atlas2/studio-url";
import type { Project } from "@/lib/atlas2/types";
import { BatchImporter } from "./BatchImporter";
import type { LiveDraft } from "./ManuscriptEditor";
import { AssistResultPanel, type AssistSession } from "./AssistResultPanel";
import { ChapterList } from "./ChapterList";
import { Coord, Head, KindBadge, ProviderTag, fallbackNotice } from "./studio-shared";
import { client } from "./client";
import { useEffect, useMemo, useRef, useState } from "react";
import { approvedCanonFacts, groupCanonByTitle, searchBibleGroups } from "@/lib/atlas2/bible-index";
import { approvedCanonAt, knowledgeSlice, relationshipSlice } from "@/lib/atlas2/temporal-canon";
import { buildSpanIndex, sourceRef } from "@/lib/atlas2/citation";
import { shouldSubmitOnEnter } from "@/lib/atlas2/ime";
import { visibleChapters } from "@/lib/atlas2/source-lifecycle";
import {
  INCLUDE_LABEL,
  PRESET_INCLUDE,
  PRESET_LABEL,
  type ExportInclude,
  type ExportPreset,
} from "@/lib/atlas2/export-presets";
import type { CanonKind, ContextAnswer, ContextCitation, DraftReview, ReviewCategory, ReviewJob } from "@/lib/atlas2/types";
import { CANON_KIND_LABEL, REVIEW_CATEGORY_LABEL } from "@/lib/atlas2/types";
import { withAskRetrievalSources } from "@/lib/atlas2/ask-grounding";
import { isOverviewWritten } from "@/lib/atlas2/overview-status";
import { FE15 } from "@/lib/atlas2/studio-copy";
import { defaultAskScope } from "@/lib/atlas2/ask-scope";
import { formatAskAnswer, type AskSpan } from "@/lib/atlas2/ask-answer-format";
import { isOpenReviewIssue } from "@/lib/atlas2/review-issues";

export const DOCK_TABS: { key: DockPanel; label: string; short?: string }[] = [
  { key: "chapters", label: "회차" },
  { key: "canon", label: "설정" },
  { key: "ask", label: "물어보기" },
  { key: "review", label: "설정·연속성 점검", short: "점검" },
  { key: "overview", label: "개요" },
  { key: "assist", label: "다듬기" },
];

export function DockTabs({
  panel,
  onPanel,
}: {
  panel: DockPanel | null;
  onPanel: (panel: DockPanel | null) => void;
}) {
  return (
    <div className="dock-chrome">
      {panel && (
        <div className="dock-chrome-bar">
          <button type="button" className="dock-close" onClick={() => onPanel(null)} aria-label="곁창 닫기">
            닫기
          </button>
        </div>
      )}
      <div className="dock-tabs" role="tablist" aria-label="곁창 메뉴">
        {DOCK_TABS.map((tab) => (
          <button
            key={tab.key}
            role="tab"
            className="dock-tab"
            aria-label={tab.label}
            aria-selected={panel === tab.key}
            onClick={() => onPanel(panel === tab.key ? null : tab.key)}
          >
            {tab.short || tab.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function DockLauncher({
  panel,
  onPanel,
}: {
  panel: DockPanel | null;
  onPanel: (panel: DockPanel) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && rootRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [menuOpen]);

  return (
    <div
      ref={rootRef}
      className="studio-fab"
      data-open={menuOpen ? "1" : undefined}
      data-dock={panel ? "1" : undefined}
    >
      {menuOpen && (
        <div className="studio-fab-menu" role="menu" aria-label="곁창 메뉴">
          {DOCK_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="menuitem"
              className="studio-fab-item"
              aria-current={panel === tab.key ? "true" : undefined}
              onClick={() => {
                onPanel(tab.key);
                setMenuOpen(false);
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        className="studio-fab-button"
        data-testid="studio-side-panel"
        aria-label={FE15.sidePanel}
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        onClick={() => setMenuOpen((value) => !value)}
      >
        <span className="studio-fab-icon" aria-hidden="true" />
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
  activeChapterId,
  onSelectChapter,
  onAddChapter,
  onChapterDeleted,
  onOpenInbox,
  closeOnChapterSelect,
}: {
  project: Project;
  setProject: (project: Project) => void;
  panel: DockPanel;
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
  activeChapterId?: string | null;
  onSelectChapter?: (chapterId: string) => void;
  onAddChapter?: () => void;
  onChapterDeleted?: (chapterId: string | null) => void;
  onOpenInbox?: () => void;
  closeOnChapterSelect?: boolean;
}) {
  return (
    <section className="studio-dock-sheet" aria-label="곁창">
      <button type="button" className="dock-handle" aria-label="곁창 닫기" onClick={() => onPanel(null)} />
      <DockTabs panel={panel} onPanel={onPanel} />
      <div className="dock-body" data-panel={panel}>
        {panel === "chapters" && (
          <ChapterList
            project={project}
            activeId={activeChapterId || ""}
            readOnly={readOnly}
            onSelect={(id) => {
              onSelectChapter?.(id);
              if (closeOnChapterSelect) onPanel(null);
            }}
            onAdd={() => {
              onAddChapter?.();
              if (closeOnChapterSelect) onPanel(null);
            }}
            flash={flash}
            setProject={setProject}
            onOpenInbox={onOpenInbox}
            onDeleted={(id) => {
              onChapterDeleted?.(id);
              if (closeOnChapterSelect) onPanel(null);
            }}
          />
        )}
        {panel === "canon" && <BiblePanel project={project} setProject={setProject} flash={flash} readOnly={readOnly} onOpenSources={onOpenSources} />}
        {panel === "ask" && <AskPanel project={project} setProject={setProject} busy={busy} setBusy={setBusy} flash={flash} readOnly={readOnly} onJumpToCitation={onJumpToCitation} currentChapterId={draft?.chapterId} />}
        {panel === "review" && <ReviewPanel project={project} setProject={setProject} busy={busy} setBusy={setBusy} flash={flash} draft={draft} readOnly={readOnly} onJumpToCitation={onJumpToCitation} />}
        {panel === "overview" && <OverviewPanel project={project} setProject={setProject} busy={busy} setBusy={setBusy} flash={flash} readOnly={readOnly} onCloseRequest={() => onPanel(null)} onDirtyChange={onOverviewDirtyChange} />}
        {panel === "assist" && <AssistResultPanel session={assistSession || null} />}
      </div>
    </section>
  );
}

function BiblePanel({
  project,
  setProject,
  flash,
  readOnly,
  onOpenSources,
}: {
  project: Project;
  setProject: (project: Project) => void;
  flash: (message: string, error?: boolean) => void;
  readOnly: boolean;
  onOpenSources: () => void;
}) {
  const spanIndex = useMemo(() => buildSpanIndex(project.sources), [project.sources]);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"all" | CanonKind>("all");
  const [throughOrder, setThroughOrder] = useState<"all" | number>("all");
  const [validFrom, setValidFrom] = useState("");
  const [knownBy, setKnownBy] = useState("");
  const [supersedes, setSupersedes] = useState("");
  const [evidenceId, setEvidenceId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [statement, setStatement] = useState("");
  const [createKind, setCreateKind] = useState<CanonKind>("setting");
  const chapters = visibleChapters(project);
  const approved = throughOrder === "all"
    ? approvedCanonFacts(project.candidates)
    : approvedCanonAt(project, throughOrder);
  const revalidation = project.candidates.filter((candidate) => candidate.status === "needs_revalidation");
  const groups = searchBibleGroups(groupCanonByTitle(approved), query, kind);
  const kinds: Array<{ key: "all" | CanonKind; label: string }> = [
    { key: "all", label: "전체" },
    ...(["character", "setting", "event", "relationship", "foreshadowing", "knowledge"] as CanonKind[])
      .map((key) => ({ key, label: key === "setting" ? "세계·장소" : CANON_KIND_LABEL[key] })),
  ];

  const mutate = async (candidateId: string, action: "retire" | "update-approved" | "approve", patch?: { statement?: string }) => {
    try {
      const response = await client.decide(project.id, candidateId, action, patch);
      setProject(response.project);
    } catch (error) {
      flash((error as Error).message, true);
    }
  };

  return (
    <div className="dock-panel">
      <Head title="설정집" desc="이 회차 기준으로 유효한 설정만 확정 사실로 봅니다. 재확인 대기는 경고이며 확정하지 않습니다." />
      <button className="btn btn-sm btn-ghost" onClick={onOpenSources}>{FE15.addNote}</button>
      {!readOnly && (
        <form
          className="panel panel-v2"
          onSubmit={(event) => {
            event.preventDefault();
            void client.createCanon(project.id, {
              title,
              statement,
              kind: createKind,
              validFromChapterOrder: validFrom.trim() ? Number(validFrom) : undefined,
              knownByCharacterIds: knownBy.split(",").map((item) => item.trim()).filter(Boolean),
              supersedesCanonId: supersedes.trim() || undefined,
            })
              .then((response) => { setProject(response.project); setTitle(""); setStatement(""); setValidFrom(""); setKnownBy(""); setSupersedes(""); flash("설정을 추가했습니다."); })
              .catch((error) => flash(error.message, true));
          }}
        >
          <label className="label">직접 설정 추가</label>
          <input className="field" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="이름" aria-label="설정 이름" />
          <select className="field" value={createKind} onChange={(event) => setCreateKind(event.target.value as CanonKind)} aria-label="설정 종류">
            {(Object.entries(CANON_KIND_LABEL) as [CanonKind, string][]).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          <textarea className="field compact-textarea" value={statement} onChange={(event) => setStatement(event.target.value)} placeholder="한 문장 설정" aria-label="설정 문장" />
          <input className="field" value={validFrom} onChange={(event) => setValidFrom(event.target.value)} placeholder="유효 시작 회차 번호(0=1화)" aria-label="유효 시작 회차" />
          <input className="field" value={knownBy} onChange={(event) => setKnownBy(event.target.value)} placeholder="아는 인물, 쉼표로 구분" aria-label="아는 인물" />
          <input className="field" value={supersedes} onChange={(event) => setSupersedes(event.target.value)} placeholder="대체하는 이전 설정 id" aria-label="대체 설정" />
          <button className="btn btn-sm btn-primary" type="submit" disabled={title.trim().length < 1 || statement.trim().length < 2}>설정 저장</button>
        </form>
      )}
      {revalidation.length > 0 && (
        <section className="panel panel-v2">
          <h2>재확인 대기</h2>
          {revalidation.map((candidate) => (
            <div className="bible-fact" key={candidate.id}>
              <p>{candidate.title}: {candidate.statement}</p>
              {!readOnly && <button className="btn btn-sm" onClick={() => void mutate(candidate.id, "approve")}>다시 확인</button>}
            </div>
          ))}
        </section>
      )}
      {approved.length === 0 ? (
        <div className="empty-note">아직 확인한 설정이 없습니다.</div>
      ) : (
        <div className="stage-stack">
          <div className="bible-toolbar">
            <input className="field" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="이름, 설정 문장 검색" aria-label="설정집 검색" />
            <select className="field" value={throughOrder === "all" ? "all" : String(throughOrder)} onChange={(event) => setThroughOrder(event.target.value === "all" ? "all" : Number(event.target.value))} aria-label="이 회차 기준">
              <option value="all">전체 회차</option>
              {chapters.map((chapter) => (
                <option key={chapter.id} value={chapter.order}>{chapter.title} 기준</option>
              ))}
            </select>
            {typeof throughOrder === "number" && (
              <p className="dock-note">이 회차 기준 지식 {knowledgeSlice(project, { throughChapterOrder: throughOrder }).length} · 관계 {relationshipSlice(project, throughOrder).length}</p>
            )}
            <div className="segmented-control bible-filters" aria-label="설정 종류 필터">{kinds.map((item) => <button key={item.key} aria-pressed={kind === item.key} onClick={() => setKind(item.key)}>{item.label}</button>)}</div>
          </div>
          {groups.length === 0 ? <div className="empty-note">검색 조건에 맞는 설정이 없습니다.</div> : (
            <div className="bible-masonry">
              {groups.map((group) => (
                <article className="bible-card" key={group.title}>
                  <h2>{group.title}</h2>
                  {group.facts.map((candidate) => (
                    <div className="bible-fact" key={candidate.id}>
                      <div className="cand-head"><KindBadge kind={candidate.kind} /></div>
                      <p>{candidate.statement}</p>
                      {candidate.supersedesCanonId && (
                        <p className="dock-note">
                          {project.candidates.find((item) => item.id === candidate.supersedesCanonId)?.title || "이전 설정"}
                          {" → "}
                          {candidate.title}
                        </p>
                      )}
                      {candidate.tags.length > 0 && <div className="tag-list">{candidate.tags.map((tag) => <span key={tag}>{tag}</span>)}</div>}
                      {candidate.evidence.length > 0 && <button className="text-command" onClick={() => setEvidenceId((value) => value === candidate.id ? null : candidate.id)}>{evidenceId === candidate.id ? "근거 접기" : `출처 ${candidate.evidence.length}개`}</button>}
                      {evidenceId === candidate.id && <div className="cite-list">{candidate.evidence.map((id) => { const hit = spanIndex.get(id); return hit ? <div className="cite" key={id}><Coord>{sourceRef(spanIndex, id)}</Coord><span className="txt">{hit.span.text}</span></div> : null; })}</div>}
                      {!readOnly && (
                        <div className="btn-row">
                          <button className="btn btn-sm" onClick={() => {
                            const next = window.prompt("승인 설정 문장", candidate.statement);
                            if (next && next.trim()) void mutate(candidate.id, "update-approved", { statement: next.trim() });
                          }}>수정</button>
                          <button className="btn btn-sm btn-ghost" onClick={() => void mutate(candidate.id, "retire")}>폐기</button>
                        </div>
                      )}
                    </div>
                  ))}
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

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
  const [threadId, setThreadId] = useState<string | undefined>();
  const [parentAnswerId, setParentAnswerId] = useState<string | undefined>();
  const [audience, setAudience] = useState<"writer" | "reader">("writer");
  const [through, setThrough] = useState<"current" | "all" | number>("current");
  const chapters = visibleChapters(project);
  const currentOrder = chapters.find((chapter) => chapter.id === currentChapterId)?.order;
  const spanIndex = useMemo(() => buildSpanIndex(withAskRetrievalSources(project).sources), [project]);
  const askExamples = useMemo(() => {
    const lead = project.characters.find((character) => character.name.trim())?.name.trim();
    const canonTitle = approvedCanonFacts(project.candidates).find((candidate) => candidate.title.trim())?.title.trim();
    return [
      lead ? `${lead}가 지금까지 알고 있는 사실은?` : "주인공이 지금까지 알고 있는 사실은?",
      "주요 인물들의 관계가 어떻게 변했어?",
      canonTitle ? `${canonTitle} 설정이 처음 나온 근거를 보여줘.` : "이 설정이 처음 나온 회차와 근거를 보여줘.",
      "아직 회수되지 않은 복선 후보가 있어?",
    ];
  }, [project.candidates, project.characters]);
  const scope = defaultAskScope(through === "current" ? currentOrder : through === "all" ? undefined : through);
  scope.audience = audience;
  if (through === "all") scope.throughChapterOrder = undefined;
  const ask = async () => {
    if (q.trim().length < 2) return;
    setBusy("근거 찾는 중");
    try {
      const { answer } = await client.ask(project.id, q.trim(), {
        threadId,
        parentAnswerId,
        scope,
        currentChapterId,
      });
      setProject({ ...project, answers: [answer, ...project.answers] });
      setThreadId(answer.threadId);
      setParentAnswerId(answer.id);
      setQ("");
    } catch (e) {
      flash((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };
  const sortedAnswers = project.answers.slice().sort((left, right) => Number(Boolean(right.pinned)) - Number(Boolean(left.pinned)) || right.createdAt - left.createdAt);
  return (
    <div className="dock-panel">
      <Head title="물어보기" desc="범위 안의 원고와 확인한 설정만 근거로 답합니다." />
      {readOnly ? (
        <p className="dock-note">보기 권한에서는 질문할 수 없습니다. 기존 답변만 볼 수 있습니다.</p>
      ) : (
        <div className="panel panel-v2 section-stack">
          <p className="dock-note"><b>새 설정을 만드는 기능이 아닙니다.</b> 저장한 개요·원고·확인한 설정에서 답과 출처를 찾아줍니다. 인물의 지식, 관계 변화, 설정의 첫 등장, 복선 근거처럼 확인하고 싶은 내용을 질문하세요.</p>
          <div className="field-group">
            <label className="label">범위</label>
            <select className="field" value={through === "current" || through === "all" ? through : String(through)} onChange={(event) => {
              const value = event.target.value;
              setThrough(value === "current" || value === "all" ? value : Number(value));
            }} aria-label="질문 범위">
              <option value="current">현재 회차까지</option>
              <option value="all">전체</option>
              {chapters.map((chapter) => (
                <option key={chapter.id} value={chapter.order}>{chapter.title}까지</option>
              ))}
            </select>
            <select className="field" value={audience} onChange={(event) => setAudience(event.target.value as "writer" | "reader")} aria-label="답변 대상">
              <option value="writer">작가 비공개</option>
              <option value="reader">독자 공개</option>
            </select>
          </div>
          <div className="stage-stack" aria-label="질문 예시">
            <span className="eyebrow">이렇게 물어보세요</span>
            {askExamples.map((example) => (
              <button key={example} type="button" className="text-command" onClick={() => setQ(example)} disabled={!!busy}>{example}</button>
            ))}
          </div>
          <div className="starter starter-flat">
            <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => shouldSubmitOnEnter(e) && void ask()} placeholder="예: 이 설정이 처음 나온 근거를 보여줘" aria-label="질문" />
            <button className="btn btn-primary" onClick={() => void ask()} disabled={!!busy || q.trim().length < 2}>{busy ? <span className="spinner" /> : "물어보기"}</button>
          </div>
        </div>
      )}
      {sortedAnswers.length === 0 ? (
        <div className="empty-note">위 예시를 누르거나 작품에서 확인하고 싶은 내용을 직접 물어보세요.</div>
      ) : (
        sortedAnswers.map((a) => (
          <AnswerCard
            key={a.id}
            a={a}
            spanIndex={spanIndex}
            onJumpToCitation={onJumpToCitation}
            onFollowUp={() => { setQ(a.question); setThreadId(a.threadId); setParentAnswerId(a.id); }}
            onPin={() => void client.pinAnswer(project.id, a.id, !a.pinned).then((response) => {
              setProject({ ...project, answers: project.answers.map((item) => item.id === a.id ? response.answer : item) });
            })}
            onSaveCanon={() => void client.createCanon(project.id, { title: a.question.slice(0, 40), statement: a.answer.slice(0, 220) }).then((response) => setProject(response.project))}
          />
        ))
      )}
    </div>
  );
}

function AnswerCard({ a, spanIndex, onJumpToCitation, onFollowUp, onPin, onSaveCanon }: {
  a: ContextAnswer;
  spanIndex: ReturnType<typeof buildSpanIndex>;
  onJumpToCitation?: (citation: ContextCitation) => void;
  onFollowUp?: () => void;
  onPin?: () => void;
  onSaveCanon?: () => void;
}) {
  return (
    <div className="panel panel-v2">
      <div className="panel-title panel-title-v2">
        <h2 className="answer-title">{a.question}</h2>
        <ProviderTag fallback={a.fallback} />
      </div>
      <div className="answer-flags">
        <span className={`badge ${a.grounded === false ? "badge-warn" : ""}`}>{a.grounded === false ? "근거 없음" : "근거 있음"}</span>
        {a.stale && <span className="badge">이전 근거</span>}
        {a.pinned && <span className="badge">고정</span>}
      </div>
      <div className="answer"><AskAnswerBody text={a.answer} /></div>
      {a.uncertainty && <div className="uncertain">참고 · {a.uncertainty}</div>}
      {a.citations.length > 0 && (
        <div className="cite-list">
          {a.citations.map((c, i) => (
            <button type="button" className="cite cite-jump" key={i} onClick={() => onJumpToCitation?.(c)}>
              <Coord>{c.kind === "canon" ? "설정" : c.id === "overview" ? "개요" : sourceRef(spanIndex, c.id)}</Coord>
              <span className="txt">{c.text}</span>
            </button>
          ))}
        </div>
      )}
      <div className="btn-row">
        <button className="btn btn-sm" onClick={onFollowUp}>다시 묻기</button>
        <button className="btn btn-sm" onClick={() => void navigator.clipboard.writeText(a.answer)}>복사</button>
        <button className="btn btn-sm" onClick={onPin}>{a.pinned ? "고정 해제" : "고정"}</button>
        <button className="btn btn-sm" onClick={onSaveCanon}>설정 후보로 저장</button>
      </div>
    </div>
  );
}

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
        chapterId: draft?.chapterId,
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
        flash(`점검 ${coverage.reviewedCharacters.toLocaleString("ko-KR")} / ${coverage.totalCharacters.toLocaleString("ko-KR")}자`);
      } else {
        flash(`점검이 일부만 끝났습니다. ${coverage.reviewedCharacters.toLocaleString("ko-KR")} / ${coverage.totalCharacters.toLocaleString("ko-KR")}자`, true);
      }
    } catch (e) {
      flash((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="dock-panel">
      <Head title={FE15.reviewContinuity} desc="지금 회차를 설정과 대조해 앞뒤를 봅니다. 문장 수정은 원고 선택 메뉴에서 고릅니다." />
      {readOnly ? (
        <p className="dock-note">보기 권한에서는 점검을 실행할 수 없습니다. 기존 결과만 볼 수 있습니다.</p>
      ) : (
        <div className="panel panel-v2">
          <p className="dock-note">점검 결과가 0건이면 설정과 앞뒤가 명백하게 충돌하지 않았다는 뜻입니다. 윤문, 대사 다듬기, 몰입감 살리기는 원고에서 원하는 문장이나 문단을 선택해 실행하세요.</p>
          <p className="dock-note">{draft?.title ? `${draft.title} 원고를 점검합니다.` : "점검할 회차가 없습니다."}</p>
          <button className="btn btn-primary" onClick={() => void run()} disabled={!!busy || text.trim().length < 10}>
            {busy ? <span className="spinner" /> : "이 회차 점검하기"}
          </button>
          <button className="text-command" onClick={() => setPasteOpen((value) => !value)}>{pasteOpen ? "다른 초안 접기" : "다른 초안 붙여넣기"}</button>
          {pasteOpen && (
            <>
              <label className="label">초안 이름 (선택)</label>
              <input className="field" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="예: 12화 초안" />
              <label className="label field-label-spaced">초안 원고</label>
              <textarea className="field review-editor" value={text} onChange={(e) => setText(e.target.value)} placeholder="점검할 초안을 붙여넣으세요." />
            </>
          )}
        </div>
      )}
      {job && (
        <div className="panel panel-v2 review-coverage" data-testid="review-coverage">
          <p>
            {job.coverage.reviewedCharacters.toLocaleString("ko-KR")} / {job.coverage.totalCharacters.toLocaleString("ko-KR")}자
            {job.status === "completed" ? "" : " · 일부 구간 실패"}
          </p>
          <p>사용 승인 설정 {coverageMeta.approved} · 재확인 제외 {coverageMeta.revalidation}</p>
          {job.coverage.failedRanges.length > 0 && (
            <p className="uncertain">실패한 구간 {job.coverage.failedRanges.length}곳</p>
          )}
        </div>
      )}
      {project.reviews.map((r) => (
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
          onRemove={() => {
            if (!window.confirm("이 점검 결과를 지울까요?")) return;
            void client.deleteReview(project.id, r.id)
              .then(() => setProject({ ...project, reviews: project.reviews.filter((item) => item.id !== r.id) }))
              .catch((error) => flash((error as Error).message, true));
          }}
        />
      ))}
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
        if (block.type === "heading") return <h3 key={index}>{block.text}</h3>;
        if (block.type === "list") {
          return (
            <ul key={index}>
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}><AskSpans spans={item} /></li>
              ))}
            </ul>
          );
        }
        return <p key={index}><AskSpans spans={block.spans} /></p>;
      })}
    </>
  );
}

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
  const openIssues = r.issues
    .filter(isOpenReviewIssue)
    .filter((issue) => issueFilter === "all" || issue.category === issueFilter);
  return (
    <div className="panel panel-v2">
      <div className="panel-title panel-title-v2">
        <h2>{r.draftLabel} · 점검 결과</h2>
        <ProviderTag fallback={r.fallback} />
      </div>
      <div className="issue-filter-bar">
        <div className="segmented-control" aria-label="점검 필터">
          <button type="button" aria-pressed={issueFilter === "all"} onClick={() => setIssueFilter("all")}>전체</button>
          {(["continuity", "knowledge", "style", "unsupported", "relationship"] as const).map((category) => (
            <button key={category} type="button" aria-pressed={issueFilter === category} onClick={() => setIssueFilter(category)}>
              {category === "continuity" ? "연속" : category === "knowledge" ? "지식" : category === "style" ? "문체" : category === "unsupported" ? "근거" : "관계"}
            </button>
          ))}
        </div>
      </div>
      {r.coverage && (
        <p className="dock-note">
          {r.coverage.reviewedCharacters.toLocaleString("ko-KR")} / {r.coverage.totalCharacters.toLocaleString("ko-KR")}자
          {r.coverage.reviewedCharacters !== r.coverage.totalCharacters ? " · 전체 회차 점검은 끝나지 않았습니다" : ""}
        </p>
      )}
      <p className="cand-statement">{r.summary}</p>
      {openIssues.map((i) => (
        <div className="cand" key={i.id}>
          <div className="cand-head">
            <span className={`sev ${i.severity}`}><span className="tick" />{i.severity === "critical" ? "꼭 확인" : i.severity === "warning" ? "주의" : "참고"}</span>
            <span className="badge">{REVIEW_CATEGORY_LABEL[i.category]}</span>
            <span className="cand-title">{i.title}</span>
          </div>
          <div className="cand-statement">{i.detail}</div>
          {i.excerpt && (
            <button type="button" className="review-excerpt cite-jump" onClick={() => onJump?.({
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
          {i.suggestion && <div className="s suggestion-text">→ {i.suggestion}</div>}
          {!readOnly && (
            <div className="btn-row">
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => onDismissIssue(i.id)}>삭제</button>
            </div>
          )}
        </div>
      ))}
      {openIssues.length === 0 && <p className="dock-note">남은 점검 항목이 없습니다.</p>}
      {!readOnly && (
        <div className="btn-row">
          <button type="button" className="btn btn-sm btn-ghost" onClick={onRemove}>이 결과 지우기</button>
        </div>
      )}
    </div>
  );
}

function OverviewPanel({ project, setProject, busy, setBusy, flash, readOnly, onCloseRequest, onDirtyChange }: {
  project: Project;
  setProject: (project: Project) => void;
  busy: string | null;
  setBusy: (value: string | null) => void;
  flash: (message: string, error?: boolean) => void;
  readOnly: boolean;
  onCloseRequest?: () => void;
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

  const requestClose = () => {
    onCloseRequest?.();
  };
  const staleSuggestion = Boolean(project.overviewSuggestion?.sourceChapters.some((source) => {
    const chapter = project.manuscripts.find((candidate) => candidate.id === source.chapterId);
    return !chapter || chapter.version !== source.version;
  }));

  const retry = async () => {
    setBusy("개요 제안받는 중");
    setProject({ ...project, overviewStatus: "generating" });
    try {
      const response = await client.suggestOverview(project.id);
      setProject(response.project);
      const suggestion = response.project.overviewSuggestion;
      if (suggestion) {
        setTitle(suggestion.title);
        setGenre(suggestion.genre);
        setLogline(suggestion.logline);
        setPremise(suggestion.premise);
        setToneTags(suggestion.toneTags.join(", "));
        setCharacters(suggestion.characters);
        setEpisodeSeeds(suggestion.episodeSeeds);
      }
      if (response.retryable) {
        flash(response.error || "원고가 조금 더 쌓이면 개요를 제안할 수 있습니다.");
      } else {
        flash("원고에서 개요 제안을 만들었습니다. 확인 후 저장하세요.");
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

  return (
    <div className="dock-panel">
      <Head title="작품 개요" desc="원고에서 확인되는 작품 방향을 정리합니다." />
      {dirty && <p className="inline-warning" data-testid="overview-dirty">저장하지 않은 개요가 있습니다.</p>}
      <button type="button" className="btn btn-sm btn-ghost" onClick={requestClose}>개요 닫기</button>
      {project.creationMode === "manuscript" && (
        <div className={`overview-status ${project.overviewStatus || "empty"}`} role="status">
          <div>
            <strong>{project.overviewStatus === "generating" ? "원고에서 개요를 제안하는 중" : project.overviewStatus === "suggested" ? "개요 제안이 도착했습니다" : isOverviewWritten(project) ? "작가가 저장한 개요" : project.overviewStatus === "failed" ? "개요 제안을 만들지 못했습니다" : "아직 원고 개요가 없습니다"}</strong>
          </div>
          {!readOnly && project.overviewStatus !== "generating" && <button className="btn btn-sm" onClick={() => void retry()} disabled={!!busy}>{project.overviewStatus === "empty" ? "개요 제안받기" : "다시 제안받기"}</button>}
        </div>
      )}
      {staleSuggestion && <div className="inline-warning">이 제안 이후 원고가 수정되었습니다.</div>}
      {titleCandidates.length > 1 && (
        <section className="panel section-stack panel-v2" aria-label="웹소설 제목 후보">
          <div className="panel-title panel-title-v2"><h2>웹소설 제목 후보</h2><span className="conf">{titleCandidates.length}개</span></div>
          <p className="dock-note">장르, 주인공 역할, 도입부의 갈등과 관계 훅을 서로 다른 각도로 잡은 후보입니다. 마음에 드는 제목을 누르면 아래 제목 칸에 반영됩니다.</p>
          <div className="stage-stack">
            {titleCandidates.map((candidate) => (
              <button
                key={candidate}
                type="button"
                className="text-command"
                aria-pressed={title === candidate}
                onClick={() => setTitle(candidate)}
                disabled={readOnly}
              >
                {title === candidate ? "선택됨 · " : ""}{candidate}
              </button>
            ))}
          </div>
        </section>
      )}
      <section className="panel section-stack panel-v2">
        <div className="field-group"><label className="label">작품 제목</label><input className="field" value={title} onChange={(event) => setTitle(event.target.value)} disabled={readOnly} aria-label="작품 제목" /></div>
        <div className="field-group"><label className="label">장르</label><input className="field" value={genre} onChange={(event) => setGenre(event.target.value)} disabled={readOnly} /></div>
        <div className="field-group"><label className="label">한 줄 소개</label><textarea className="field compact-textarea" value={logline} onChange={(event) => setLogline(event.target.value)} disabled={readOnly} /></div>
        <div className="field-group"><label className="label">작품 전제</label><textarea className="field" value={premise} onChange={(event) => setPremise(event.target.value)} disabled={readOnly} /></div>
        <div className="field-group"><label className="label">분위기</label><input className="field" value={toneTags} onChange={(event) => setToneTags(event.target.value)} disabled={readOnly} /></div>
      </section>
      <section className="panel section-stack panel-v2">
        <div className="content-toolbar"><h2>등장인물</h2>{!readOnly && <button className="btn btn-sm" onClick={() => setCharacters((items) => items.concat({ name: "", role: "", note: "" }))}>인물 추가</button>}</div>
        {characters.map((character, index) => (
          <div className="overview-item" key={`character-${index}`}>
            <input className="field" aria-label={`인물 ${index + 1} 이름`} value={character.name} onChange={(event) => setCharacters((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value } : item))} disabled={readOnly} />
            <input className="field" aria-label={`인물 ${index + 1} 역할`} value={character.role} onChange={(event) => setCharacters((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, role: event.target.value } : item))} disabled={readOnly} />
            <textarea className="field compact-textarea" aria-label={`인물 ${index + 1} 설명`} value={character.note} onChange={(event) => setCharacters((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, note: event.target.value } : item))} disabled={readOnly} />
            <textarea className="field compact-textarea" aria-label={`인물 ${index + 1} 대표 대사`} value={(character.voiceSamples || []).join("\n")} onChange={(event) => setCharacters((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, voiceSamples: event.target.value.split("\n").map((line) => line.trim()).filter(Boolean) } : item))} placeholder="대표 대사, 줄마다 하나" disabled={readOnly} />
          </div>
        ))}
      </section>
      <section className="panel section-stack panel-v2">
        <div className="content-toolbar"><h2>회차별 요약</h2>{!readOnly && <button className="btn btn-sm" onClick={() => setEpisodeSeeds((items) => items.concat({ no: items.length + 1, title: "", beat: "" }))}>회차 추가</button>}</div>
        {episodeSeeds.map((episode, index) => (
          <div className="overview-item" key={`episode-${index}`}>
            <input className="field" aria-label={`${index + 1}화 번호`} value={episode.no} onChange={(event) => setEpisodeSeeds((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, no: Number(event.target.value) || item.no } : item))} disabled={readOnly} />
            <input className="field" aria-label={`${index + 1}화 제목`} value={episode.title} onChange={(event) => setEpisodeSeeds((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, title: event.target.value } : item))} disabled={readOnly} />
            <textarea className="field compact-textarea" aria-label={`${index + 1}화 요약`} value={episode.beat} onChange={(event) => setEpisodeSeeds((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, beat: event.target.value } : item))} disabled={readOnly} />
          </div>
        ))}
      </section>
      <section className="panel section-stack panel-v2">
        <h2>문체 가이드</h2>
        <textarea className="field compact-textarea" aria-label="작가 문체 가이드" value={styleGuideText} onChange={(event) => setStyleGuideText(event.target.value)} placeholder="줄마다 규칙 하나. 모든 문장 다듬기에 공통 적용됩니다." disabled={readOnly} />
      </section>
      {project.overviewSuggestion && (
        <section className="panel panel-v2">
          <h2>제안과 저장본</h2>
          {project.overviewSuggestion.logline !== project.logline && (
            <p className="inline-diff"><del>{project.logline}</del> <ins>{project.overviewSuggestion.logline}</ins></p>
          )}
          {project.overviewSuggestion.premise !== project.premise && (
            <p className="dock-note">전제 제안이 저장본과 다릅니다.</p>
          )}
        </section>
      )}
      {!readOnly && <button className="btn btn-primary" onClick={() => void save()} disabled={!!busy || !title.trim() || !logline.trim() || !premise.trim()}>{busy ? <span className="spinner" /> : "개요로 저장"}</button>}
    </div>
  );
}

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
          ? `${res.candidates.length}개를 뽑았어요 (${fallbackNotice(res.fallbackReason)})`
          : `AI가 ${res.candidates.length}개를 뽑았어요`
      );
      if (res.candidates.length > 0) onOpenInbox();
    } catch (e) {
      flash((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="studio-dialog" role="dialog" aria-labelledby="sources-title">
      <div className="studio-dialog-card">
        <div className="content-toolbar">
          <h2 id="sources-title">{FE15.addNote}</h2>
          <button className="btn btn-sm btn-ghost" onClick={onClose}>닫기</button>
        </div>
        <Head title="자료" desc="메모나 초안을 문장 단위로 저장합니다." />
        <div className="panel panel-v2">
          <label className="label">자료 이름 (선택)</label>
          <input className="field" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="예: 1화 초안 / 세계관 메모" />
          <label className="label field-label-spaced">내용</label>
          <textarea className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder="작품 설정, 인물, 사건, 메모를 그대로 붙여넣으세요." />
          <button className="btn btn-primary section-gap-top" onClick={() => void ingestText()} disabled={readOnly || !!busy || text.trim().length < 4}>
            {busy ? <span className="spinner" /> : "자료 넣고 설정 뽑기"}
          </button>
        </div>
        <BatchImporter project={project} setProject={setProject} destination="sources" readOnly={readOnly} flash={flash} onCandidatesFound={onOpenInbox} />
        <div className="panel panel-v2">
          <div className="panel-title panel-title-v2"><h2>넣은 자료</h2><span className="conf">{project.sources.length}개</span></div>
          {project.sources.length === 0 ? <div className="empty-note">아직 넣은 자료가 없습니다.</div> : project.sources.map((s) => (
            <div className="bible-item" key={s.id}>
              <div className="t">{s.label} <span className="badge badge-spaced">{s.kind}</span></div>
              <div className="s">문장 {s.spans.length}개 · 글자 {s.text.length.toLocaleString()}자</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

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
  const [firstN, setFirstN] = useState(3);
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
  const toggle = (id: string) => setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : current.concat(id));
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
        flash("확인이 끝나지 않은 설정이 있습니다. 포함 여부를 선택한 뒤 다시 내려받으세요.", true);
        setStep(2);
      } else {
        flash(err.message, true);
      }
    } finally {
      setBusy(false);
    }
  };
  const steps = ["목적", "회차", "항목", "미리보기", "다운로드"];
  return (
    <div className="studio-dialog" role="dialog" aria-labelledby="export-title" data-testid="export-wizard">
      <div className="studio-dialog-card">
        <div className="content-toolbar">
          <h2 id="export-title">{FE15.submissionPack}</h2>
          <button className="btn btn-sm btn-ghost" onClick={onClose}>닫기</button>
        </div>
        <p className="dock-note">{steps[step]} · {step + 1}/{steps.length}</p>
        {step === 0 && (
          <div className="panel panel-v2" data-testid="export-purpose">
            {(Object.keys(PRESET_LABEL) as ExportPreset[]).map((preset) => (
              <button
                key={preset}
                className={`btn ${purpose === preset ? "btn-primary" : ""}`}
                onClick={() => choosePurpose(preset)}
              >
                {PRESET_LABEL[preset]}
              </button>
            ))}
          </div>
        )}
        {step === 1 && (
          <div className="panel panel-v2">
            <div className="segmented-control" aria-label="회차 범위">
              <button type="button" aria-pressed={chapterMode === "all"} onClick={() => setChapterMode("all")}>전체</button>
              <button type="button" aria-pressed={chapterMode === "firstN"} onClick={() => setChapterMode("firstN")}>첫 N화</button>
              <button type="button" aria-pressed={chapterMode === "pick"} onClick={() => setChapterMode("pick")}>직접 선택</button>
            </div>
            {chapterMode === "firstN" && (
              <label className="label">
                첫
                <input className="field" type="number" min={1} max={chapters.length} value={firstN} onChange={(event) => setFirstN(Number(event.target.value) || 1)} aria-label="첫 회차 수" />
                화
              </label>
            )}
            {chapterMode === "pick" && chapters.map((chapter) => (
              <label key={chapter.id} className="export-chapter">
                <input type="checkbox" checked={selected.includes(chapter.id)} onChange={() => toggle(chapter.id)} />
                {chapter.title}
              </label>
            ))}
          </div>
        )}
        {step === 2 && (
          <div className="panel panel-v2">
            {(Object.keys(INCLUDE_LABEL) as (keyof ExportInclude)[]).map((key) => (
              <label key={key} className="export-chapter">
                <input type="checkbox" checked={include[key]} onChange={(event) => setInclude((current) => ({ ...current, [key]: event.target.checked }))} />
                {INCLUDE_LABEL[key]}
              </label>
            ))}
            {unverified > 0 && (
              <label className="export-chapter">
                <input type="checkbox" checked={includeUnverified} onChange={(event) => setIncludeUnverified(event.target.checked)} />
                미검증 설정 {unverified}건 포함
              </label>
            )}
          </div>
        )}
        {step === 3 && (
          <div className="panel panel-v2">
            <p>{chosenIds.length}개 회차 · {PRESET_LABEL[purpose]}</p>
            <ul>{chapters.filter((chapter) => chosenIds.includes(chapter.id)).map((chapter) => <li key={chapter.id}>{chapter.title} · {(typeof chapter.content === "string" ? chapter.content.length : chapter.characterCount || 0).toLocaleString("ko-KR")}자</li>)}</ul>
          </div>
        )}
        {step === 4 && (
          <div className="btn-row">
            <button className="btn btn-primary" disabled={busy || chosenIds.length === 0} onClick={() => void download(purpose === "backup" ? "json" : "docx")}>워드/JSON 내려받기</button>
            {purpose !== "backup" && <button className="btn" disabled={busy} onClick={() => void download("md")}>마크다운</button>}
          </div>
        )}
        <div className="btn-row">
          {step > 0 && <button className="btn" onClick={() => setStep((value) => value - 1)}>이전</button>}
          {step < 4 && <button className="btn btn-primary" onClick={() => setStep((value) => value + 1)}>다음</button>}
        </div>
      </div>
    </div>
  );
}
