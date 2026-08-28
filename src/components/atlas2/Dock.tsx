"use client";

import type { DockPanel } from "@/lib/atlas2/studio-url";
import type { Project } from "@/lib/atlas2/types";
import { BatchImporter } from "./BatchImporter";
import type { LiveDraft } from "./ManuscriptEditor";
import { Coord, Head, KindBadge, ProviderTag, fallbackNotice } from "./studio-shared";
import { client } from "./client";
import { useEffect, useMemo, useState } from "react";
import { approvedCanonFacts, groupCanonByTitle, searchBibleGroups } from "@/lib/atlas2/bible-index";
import { buildSpanIndex, sourceRef } from "@/lib/atlas2/citation";
import { shouldSubmitOnEnter } from "@/lib/atlas2/ime";
import { visibleChapters } from "@/lib/atlas2/source-lifecycle";
import type { CanonKind, ContextAnswer, ContextCitation, DraftReview, ReviewJob } from "@/lib/atlas2/types";
import { CANON_KIND_LABEL, REVIEW_CATEGORY_LABEL } from "@/lib/atlas2/types";
import { withAskRetrievalSources } from "@/lib/atlas2/ask-grounding";
import { isOverviewWritten } from "@/lib/atlas2/overview-status";

export const DOCK_TABS: { key: DockPanel; label: string }[] = [
  { key: "canon", label: "설정" },
  { key: "ask", label: "물어보기" },
  { key: "review", label: "점검" },
  { key: "overview", label: "개요" },
];

export function DockTabs({
  panel,
  onPanel,
}: {
  panel: DockPanel | null;
  onPanel: (panel: DockPanel | null) => void;
}) {
  return (
    <div className="studio-dock-tabs" role="tablist" aria-label="곁창 메뉴">
      {DOCK_TABS.map((tab) => (
        <button
          key={tab.key}
          role="tab"
          className="dock-tab"
          aria-selected={panel === tab.key}
          onClick={() => onPanel(panel === tab.key ? null : tab.key)}
        >
          {tab.label}
        </button>
      ))}
      {panel && (
        <button className="dock-tab dock-close" onClick={() => onPanel(null)} aria-label="곁창 닫기">
          닫기
        </button>
      )}
    </div>
  );
}

export function Dock({
  project,
  setProject,
  panel,
  busy,
  setBusy,
  flash,
  readOnly,
  draft,
  onOpenSources,
  onJumpToCitation,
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
}) {
  return (
    <section className="studio-dock-sheet" aria-label="곁창">
      <div className="dock-body">
        {panel === "canon" && <BiblePanel project={project} onOpenSources={onOpenSources} />}
        {panel === "ask" && <AskPanel project={project} setProject={setProject} busy={busy} setBusy={setBusy} flash={flash} readOnly={readOnly} onJumpToCitation={onJumpToCitation} />}
        {panel === "review" && <ReviewPanel project={project} setProject={setProject} busy={busy} setBusy={setBusy} flash={flash} draft={draft} readOnly={readOnly} onJumpToCitation={onJumpToCitation} />}
        {panel === "overview" && <OverviewPanel project={project} setProject={setProject} busy={busy} setBusy={setBusy} flash={flash} readOnly={readOnly} />}
      </div>
    </section>
  );
}

function BiblePanel({ project, onOpenSources }: { project: Project; onOpenSources: () => void }) {
  const approved = approvedCanonFacts(project.candidates);
  const spanIndex = useMemo(() => buildSpanIndex(project.sources), [project.sources]);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"all" | CanonKind>("all");
  const [evidenceId, setEvidenceId] = useState<string | null>(null);
  const groups = searchBibleGroups(groupCanonByTitle(approved), query, kind);
  const kinds: Array<{ key: "all" | CanonKind; label: string }> = [
    { key: "all", label: "전체" },
    ...(["character", "setting", "event", "relationship", "foreshadowing", "knowledge"] as CanonKind[])
      .map((key) => ({ key, label: key === "setting" ? "세계·장소" : CANON_KIND_LABEL[key] })),
  ];

  return (
    <div className="dock-panel">
      <Head title="설정집" desc="확인한 설정만 모은 목록입니다." />
      <button className="btn btn-sm btn-ghost" onClick={onOpenSources}>원본 담기</button>
      {approved.length === 0 ? (
        <div className="empty-note">아직 확인한 설정이 없습니다.</div>
      ) : (
        <div className="stage-stack">
          <div className="bible-toolbar">
            <input className="field" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="이름, 설정 문장 검색" aria-label="설정집 검색" />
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
                      {candidate.tags.length > 0 && <div className="tag-list">{candidate.tags.map((tag) => <span key={tag}>{tag}</span>)}</div>}
                      {candidate.evidence.length > 0 && <button className="text-command" onClick={() => setEvidenceId((value) => value === candidate.id ? null : candidate.id)}>{evidenceId === candidate.id ? "근거 접기" : `출처 ${candidate.evidence.length}개`}</button>}
                      {evidenceId === candidate.id && <div className="cite-list">{candidate.evidence.map((id) => { const hit = spanIndex.get(id); return hit ? <div className="cite" key={id}><Coord>{sourceRef(spanIndex, id)}</Coord><span className="txt">{hit.span.text}</span></div> : null; })}</div>}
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

function AskPanel({ project, setProject, busy, setBusy, flash, readOnly, onJumpToCitation }: {
  project: Project;
  setProject: (project: Project) => void;
  busy: string | null;
  setBusy: (value: string | null) => void;
  flash: (message: string, error?: boolean) => void;
  readOnly: boolean;
  onJumpToCitation?: (citation: ContextCitation) => void;
}) {
  const [q, setQ] = useState("");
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
  const ask = async () => {
    if (q.trim().length < 2) return;
    setBusy("근거 찾는 중");
    try {
      const { answer } = await client.ask(project.id, q.trim());
      setProject({ ...project, answers: [answer, ...project.answers] });
      setQ("");
    } catch (e) {
      flash((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="dock-panel">
      <Head title="물어보기" desc="저장된 개요와 원고, 확인한 설정을 근거로 답합니다." />
      {readOnly ? (
        <p className="dock-note">보기 권한에서는 질문할 수 없습니다. 기존 답변만 볼 수 있습니다.</p>
      ) : (
        <div className="panel panel-v2 section-stack">
          <p className="dock-note"><b>새 설정을 만드는 기능이 아닙니다.</b> 저장한 개요·원고·확인한 설정에서 답과 출처를 찾아줍니다. 인물의 지식, 관계 변화, 설정의 첫 등장, 복선 근거처럼 확인하고 싶은 내용을 질문하세요.</p>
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
      {project.answers.length === 0 ? (
        <div className="empty-note">위 예시를 누르거나 작품에서 확인하고 싶은 내용을 직접 물어보세요.</div>
      ) : (
        project.answers.map((a) => <AnswerCard key={a.id} a={a} spanIndex={spanIndex} onJumpToCitation={onJumpToCitation} />)
      )}
    </div>
  );
}

function AnswerCard({ a, spanIndex, onJumpToCitation }: {
  a: ContextAnswer;
  spanIndex: ReturnType<typeof buildSpanIndex>;
  onJumpToCitation?: (citation: ContextCitation) => void;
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
      </div>
      <div className="answer">{a.answer}</div>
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
      <Head title="점검" desc="설정·연속성 문제를 찾습니다. 문장 수정은 원고 선택 메뉴에서 고릅니다." />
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
      {project.reviews.map((r) => <ReviewCard key={r.id} r={r} onJump={onJumpToCitation} />)}
    </div>
  );
}

function ReviewCard({ r, onJump }: { r: DraftReview; onJump?: (citation: ContextCitation) => void }) {
  return (
    <div className="panel panel-v2">
      <div className="panel-title panel-title-v2">
        <h2>{r.draftLabel} · 점검 결과</h2>
        <ProviderTag fallback={r.fallback} />
      </div>
      {r.coverage && (
        <p className="dock-note">
          {r.coverage.reviewedCharacters.toLocaleString("ko-KR")} / {r.coverage.totalCharacters.toLocaleString("ko-KR")}자
          {r.coverage.reviewedCharacters !== r.coverage.totalCharacters ? " · 전체 회차 점검은 끝나지 않았습니다" : ""}
        </p>
      )}
      <p className="cand-statement">{r.summary}</p>
      {r.issues.map((i) => (
        <div className="cand" key={i.id}>
          <div className="cand-head">
            <span className={`sev ${i.severity}`}><span className="tick" />{i.severity === "critical" ? "꼭 확인" : i.severity === "warning" ? "주의" : "참고"}</span>
            <span className="badge">{REVIEW_CATEGORY_LABEL[i.category]}</span>
            <span className="cand-title">{i.title}</span>
          </div>
          <div className="cand-statement">{i.detail}</div>
          {i.excerpt && (
            <button type="button" className="prose prose-compact cite-jump" onClick={() => onJump?.({ ref: i.excerpt as string, kind: "source", id: r.chapterId || "", text: i.excerpt as string })}>
              {i.excerpt}
            </button>
          )}
          {i.suggestion && <div className="s suggestion-text">→ {i.suggestion}</div>}
        </div>
      ))}
    </div>
  );
}

function OverviewPanel({ project, setProject, busy, setBusy, flash, readOnly }: {
  project: Project;
  setProject: (project: Project) => void;
  busy: string | null;
  setBusy: (value: string | null) => void;
  flash: (message: string, error?: boolean) => void;
  readOnly: boolean;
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
  const titleCandidates = project.overviewSuggestion?.titleCandidates || [];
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
        <div className="field-group"><label className="label">작품 제목</label><input className="field" value={title} onChange={(event) => setTitle(event.target.value)} disabled={readOnly} /></div>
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
          </div>
        ))}
      </section>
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
          <h2 id="sources-title">원본 담기</h2>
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
  const [purpose, setPurpose] = useState<"submit" | "backup">("submit");
  const [selected, setSelected] = useState<string[]>(chapters.map((chapter) => chapter.id));
  const [includeUnverified, setIncludeUnverified] = useState(false);
  const [busy, setBusy] = useState(false);
  const toggle = (id: string) => setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : current.concat(id));
  const download = async (format: "docx" | "md" | "json") => {
    setBusy(true);
    try {
      await client.createExport(project.id, {
        format,
        manuscripts: true,
        chapterIds: selected,
        includeUnverifiedCanon: includeUnverified,
        jsonBackup: format === "json" || purpose === "backup",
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
          <h2 id="export-title">내보내기</h2>
          <button className="btn btn-sm btn-ghost" onClick={onClose}>닫기</button>
        </div>
        <p className="dock-note">{steps[step]} · {step + 1}/{steps.length}</p>
        {step === 0 && (
          <div className="panel panel-v2">
            <button className={`btn ${purpose === "submit" ? "btn-primary" : ""}`} onClick={() => setPurpose("submit")}>투고·제출</button>
            <button className={`btn ${purpose === "backup" ? "btn-primary" : ""}`} onClick={() => setPurpose("backup")}>백업</button>
          </div>
        )}
        {step === 1 && (
          <div className="panel panel-v2">
            {chapters.map((chapter) => (
              <label key={chapter.id} className="export-chapter">
                <input type="checkbox" checked={selected.includes(chapter.id)} onChange={() => toggle(chapter.id)} />
                {chapter.title}
              </label>
            ))}
          </div>
        )}
        {step === 2 && (
          <div className="panel panel-v2">
            <p>선택한 회차 원문을 포함합니다.</p>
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
            <p>{selected.length}개 회차 · {purpose === "backup" ? "JSON 백업" : "제출 패키지"}</p>
            <ul>{chapters.filter((chapter) => selected.includes(chapter.id)).map((chapter) => <li key={chapter.id}>{chapter.title} · {chapter.content.length.toLocaleString("ko-KR")}자</li>)}</ul>
          </div>
        )}
        {step === 4 && (
          <div className="btn-row">
            <button className="btn btn-primary" disabled={busy || selected.length === 0} onClick={() => void download(purpose === "backup" ? "json" : "docx")}>워드/JSON 내려받기</button>
            {purpose === "submit" && <button className="btn" disabled={busy} onClick={() => void download("md")}>마크다운</button>}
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
