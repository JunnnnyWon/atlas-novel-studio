"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { client } from "./client";
import type { CanonCandidate, CanonKind, Project } from "@/lib/atlas2/types";
import { CANON_KIND_LABEL } from "@/lib/atlas2/types";
import { buildSpanIndex, sourceRef } from "@/lib/atlas2/citation";
import { groupInboxCandidates } from "@/lib/atlas2/inbox-groups";
import { CANDIDATE_ACTION, candidateStatusLabel, PENDING_INBOX_LABEL, revalidationCanonCount, writerText } from "@/lib/atlas2/studio-copy";
import { Coord, KindBadge } from "./studio-shared";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";

type Decide = (id: string, action: "approve" | "reject" | "edit" | "reopen", patch?: { statement?: string; kind?: CanonKind }) => void;

/**
 * Review queue for extracted canon candidates. Desktop groups candidates by
 * entity with bulk actions; touch/mobile shows one card at a time with swipe.
 */
export function InboxOverlay({
  project,
  setProject,
  flash,
  presentation,
  onClose,
}: {
  project: Project;
  setProject: (project: Project) => void;
  flash: (message: string, error?: boolean) => void;
  presentation: "sheet" | "deck";
  onClose: () => void;
}) {
  const pending = useMemo(() => project.candidates.filter((candidate) => candidate.status === "pending"), [project.candidates]);
  const revalidation = revalidationCanonCount(project.candidates);
  const groups = useMemo(() => groupInboxCandidates(pending), [pending]);
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [working, setWorking] = useState(false);
  const [undo, setUndo] = useState<{ ids: string[]; action: "approve" | "reject" } | null>(null);
  const [decidedCount, setDecidedCount] = useState(0);
  const touchStartX = useRef(0);
  const spanIndex = useMemo(() => buildSpanIndex(project.sources), [project.sources]);
  const current = pending[Math.min(index, Math.max(0, pending.length - 1))] || null;

  useEffect(() => {
    setIndex((value) => Math.min(value, Math.max(0, pending.length - 1)));
    setSelected((ids) => ids.filter((id) => pending.some((candidate) => candidate.id === id)));
  }, [pending]);

  const decide: Decide = async (id, action, patch) => {
    try {
      const res = await client.decide(project.id, id, action, patch);
      setProject(res.project);
      if (action === "approve" || action === "reject") {
        setUndo({ ids: [id], action });
        setDecidedCount((value) => value + 1);
      }
    } catch (e) {
      flash((e as Error).message, true);
    }
  };

  const bulk = async (action: "approve" | "reject", ids = selected) => {
    if (!ids.length || working) return;
    setWorking(true);
    try {
      let next = project;
      for (const id of ids) {
        const res = await client.decide(next.id, id, action);
        next = res.project;
      }
      setProject(next);
      setUndo({ ids, action });
      setSelected([]);
      setDecidedCount((value) => value + ids.length);
      flash(action === "approve" ? `${ids.length}개를 설정집에 넣었습니다.` : `${ids.length}개를 후보에서 뺐습니다.`);
    } catch (error) {
      flash((error as Error).message, true);
    } finally {
      setWorking(false);
    }
  };

  const undoLast = async () => {
    if (!undo) return;
    try {
      let next = project;
      for (const id of undo.ids) {
        const res = await client.decide(next.id, id, "reopen");
        next = res.project;
      }
      setProject(next);
      setDecidedCount((value) => Math.max(0, value - undo.ids.length));
      setUndo(null);
    } catch (error) {
      flash((error as Error).message, true);
    }
  };

  const allSelected = pending.length > 0 && selected.length === pending.length;
  const toggle = (id: string, checked: boolean) => setSelected((ids) => checked ? ids.concat(id) : ids.filter((item) => item !== id));

  const footer = pending.length === 0 ? (
    <>
      {undo && <button type="button" className="btn btn-ghost" onClick={() => void undoLast()}>방금 결정 되돌리기</button>}
      <button type="button" className="btn btn-primary" onClick={onClose}>닫기</button>
    </>
  ) : presentation === "deck" ? (
    <>
      <span className="dialog-foot-meta">{undo ? "" : "오른쪽으로 밀면 맞아요, 왼쪽으로 밀면 아니에요"}</span>
      {undo && <button type="button" className="btn btn-ghost" onClick={() => void undoLast()}>되돌리기</button>}
    </>
  ) : selected.length > 0 ? (
    <>
      <span className="dialog-foot-meta"><b>{selected.length}개</b> 선택</span>
      <button type="button" className="btn btn-ghost" onClick={() => setSelected([])}>선택 해제</button>
      <button type="button" className="btn" onClick={() => void bulk("reject")} disabled={working}>선택 {CANDIDATE_ACTION.reject}</button>
      <button type="button" className="btn btn-primary" onClick={() => void bulk("approve")} disabled={working}>
        {working ? <span className="spinner" /> : <Icon name="check" />}
        선택 {CANDIDATE_ACTION.approve}
      </button>
    </>
  ) : (
    <>
      <span className="dialog-foot-meta">남은 후보 {pending.length}개{decidedCount ? ` · 이번에 ${decidedCount}개 결정` : ""}</span>
      {undo && <button type="button" className="btn btn-ghost" onClick={() => void undoLast()}>방금 결정 되돌리기</button>}
      <button type="button" className="btn" onClick={onClose}>나중에 하기</button>
    </>
  );

  return (
    <Dialog
      title={<>{PENDING_INBOX_LABEL} {pending.length > 0 && <span className="count">{pending.length}</span>}</>}
      description="원고와 자료에서 찾은 후보입니다. ‘맞아요’를 누른 것만 설정집에 들어가고, 점검과 물어보기의 기준이 됩니다."
      size="lg"
      className={`inbox-dialog inbox-${presentation}`}
      initialFocus="card"
      onClose={onClose}
      footer={footer}
    >
      {revalidation > 0 && (
        <p className="inline-warning">원고가 바뀌어 다시 확인해야 할 설정이 {revalidation}개 있습니다. 설정집에서 확인하세요.</p>
      )}
      {pending.length === 0 || !current ? (
        <div className="panel-empty">
          <strong>{decidedCount > 0 ? "모두 확인했습니다" : "확인할 후보가 없습니다"}</strong>
          <p>원고를 더 쓴 뒤 ‘이 회차에서 설정 찾기’를 누르면 새 후보가 여기에 모입니다.</p>
        </div>
      ) : presentation === "deck" ? (
        <div
          className="inbox-deck"
          onTouchStart={(event) => { touchStartX.current = event.changedTouches[0]?.clientX ?? 0; }}
          onTouchEnd={(event) => {
            const dx = (event.changedTouches[0]?.clientX ?? 0) - touchStartX.current;
            if (dx > 64) void decide(current.id, "approve");
            if (dx < -64) void decide(current.id, "reject");
          }}
        >
          <div className="inbox-progress" aria-hidden="true">
            <span style={{ width: `${Math.round(((decidedCount) / (decidedCount + pending.length)) * 100)}%` }} />
          </div>
          <p className="inbox-count num">{index + 1} / {pending.length}</p>
          <div className="inbox-stack">
            <CandidateCard cand={current} spanIndex={spanIndex} onDecide={decide} hideActions />
            {pending.length > 1 && <div className="inbox-stack-peek" aria-hidden="true" />}
          </div>
          <div className="inbox-deck-actions">
            <button type="button" className="btn btn-lg" onClick={() => void decide(current.id, "reject")}>{CANDIDATE_ACTION.reject}</button>
            <button type="button" className="btn btn-lg btn-primary" onClick={() => void decide(current.id, "approve")} data-autofocus="">
              <Icon name="check" />
              {CANDIDATE_ACTION.approve}
            </button>
          </div>
          {pending.length > 1 && (
            <div className="inbox-deck-nav">
              <button type="button" className="text-command" onClick={() => setIndex((value) => Math.max(0, value - 1))} disabled={index === 0}>이전 후보</button>
              <button type="button" className="text-command" onClick={() => setIndex((value) => Math.min(pending.length - 1, value + 1))} disabled={index >= pending.length - 1}>건너뛰기</button>
            </div>
          )}
        </div>
      ) : (
        <div className="inbox-list">
          <label className="check-row inbox-select-all">
            <input type="checkbox" checked={allSelected} onChange={(event) => setSelected(event.target.checked ? pending.map((item) => item.id) : [])} />
            <span>전체 선택</span>
          </label>
          {groups.map((group) => (
            <section key={group.key} className="inbox-group" aria-label={`${group.title} 후보 ${group.items.length}개`}>
              {group.items.length > 1 && (
                <header className="inbox-group-head">
                  <h3>{group.title} <span className="count">{group.items.length}</span></h3>
                  <div className="btn-row">
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => void bulk("reject", group.items.map((item) => item.id))} disabled={working}>묶음 {CANDIDATE_ACTION.reject}</button>
                    <button type="button" className="btn btn-sm" onClick={() => void bulk("approve", group.items.map((item) => item.id))} disabled={working}>묶음 {CANDIDATE_ACTION.approve}</button>
                  </div>
                </header>
              )}
              {group.items.map((candidate) => (
                <div key={candidate.id} className="inbox-row" data-selected={selected.includes(candidate.id) ? "true" : undefined}>
                  <input
                    type="checkbox"
                    className="inbox-row-check"
                    aria-label={`${candidate.title} 선택`}
                    checked={selected.includes(candidate.id)}
                    onChange={(event) => toggle(candidate.id, event.target.checked)}
                  />
                  <CandidateCard cand={candidate} spanIndex={spanIndex} onDecide={decide} />
                </div>
              ))}
            </section>
          ))}
        </div>
      )}
    </Dialog>
  );
}

function CandidateCard({
  cand,
  spanIndex,
  onDecide,
  hideActions = false,
}: {
  cand: CanonCandidate;
  spanIndex: ReturnType<typeof buildSpanIndex>;
  onDecide: Decide;
  hideActions?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [draft, setDraft] = useState(cand.statement);
  const [draftKind, setDraftKind] = useState<CanonKind>(cand.kind);
  const spans = useMemo(
    () => cand.evidence.map((id) => spanIndex.get(id)?.span).filter((sp): sp is NonNullable<typeof sp> => Boolean(sp)),
    [cand.evidence, spanIndex]
  );
  const visible = evidenceOpen ? spans : spans.slice(0, 1);

  return (
    <article className={`cand-card ${cand.status}`}>
      <header className="cand-head">
        <KindBadge kind={cand.kind} />
        <strong className="cand-title">{cand.title}</strong>
        {cand.status !== "pending" && <span className={`candidate-status ${cand.status}`}>{candidateStatusLabel(cand.status)}</span>}
      </header>
      {editing ? (
        <div className="candidate-editor">
          <div className="field-group">
            <label className="label" htmlFor={`cand-kind-${cand.id}`}>종류</label>
            <select id={`cand-kind-${cand.id}`} className="field" value={draftKind} onChange={(event) => setDraftKind(event.target.value as CanonKind)}>
              {(Object.entries(CANON_KIND_LABEL) as [CanonKind, string][]).map(([kind, label]) => (
                <option key={kind} value={kind}>{label}</option>
              ))}
            </select>
          </div>
          <div className="field-group">
            <label className="label" htmlFor={`cand-statement-${cand.id}`}>설정 문장</label>
            <textarea id={`cand-statement-${cand.id}`} className="field compact-editor" value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
          </div>
        </div>
      ) : (
        <p className="cand-statement">{writerText(cand.statement)}</p>
      )}
      {visible.length > 0 && (
        <div className="cite-list">
          {visible.map((sp) => (
            <div className="cite" key={sp.id}>
              <Coord>{sourceRef(spanIndex, sp.id)}</Coord>
              <span className="txt">{sp.text}</span>
            </div>
          ))}
        </div>
      )}
      <footer className="cand-foot">
        <span className="candidate-origin">
          {cand.origin === "local" ? "규칙 기반으로 찾음" : "AI가 찾음"}
          {spans.length > 1 && (
            <button type="button" className="text-command" onClick={() => setEvidenceOpen((value) => !value)}>
              {evidenceOpen ? "근거 접기" : `근거 ${spans.length}개 모두 보기`}
            </button>
          )}
          {spans.length === 0 && " · 근거 없음"}
        </span>
        {editing ? (
          <div className="btn-row">
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setDraft(cand.statement); setDraftKind(cand.kind); setEditing(false); }}>취소</button>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => { onDecide(cand.id, "edit", { statement: draft, kind: draftKind }); setEditing(false); }} disabled={draft.trim().length < 2}>고친 내용 저장</button>
          </div>
        ) : (
          <div className="btn-row">
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(true)}>{CANDIDATE_ACTION.edit}</button>
            {!hideActions && (
              <>
                <button type="button" className="btn btn-sm btn-reject" onClick={() => onDecide(cand.id, "reject")}>{CANDIDATE_ACTION.reject}</button>
                <button type="button" className="btn btn-sm btn-approve" onClick={() => onDecide(cand.id, "approve")} disabled={cand.status === "approved"}>{CANDIDATE_ACTION.approve}</button>
              </>
            )}
          </div>
        )}
      </footer>
    </article>
  );
}
