"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { client } from "./client";
import type { CanonCandidate, CanonKind, Project } from "@/lib/atlas2/types";
import { CANON_KIND_LABEL } from "@/lib/atlas2/types";
import { buildSpanIndex, sourceRef } from "@/lib/atlas2/citation";
import { groupInboxCandidates } from "@/lib/atlas2/inbox-groups";
import { CANDIDATE_ACTION, candidateStatusLabel, PENDING_INBOX_LABEL, revalidationCanonCount, FE15 } from "@/lib/atlas2/studio-copy";
import { Coord, KindBadge } from "./studio-shared";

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
  const pending = project.candidates.filter((candidate) => candidate.status === "pending");
  const revalidation = revalidationCanonCount(project.candidates);
  const groups = useMemo(() => groupInboxCandidates(pending), [pending]);
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [undo, setUndo] = useState<{ ids: string[]; action: "approve" | "reject" } | null>(null);
  const touchStartX = useRef(0);
  const spanIndex = useMemo(() => buildSpanIndex(project.sources), [project.sources]);
  const current = pending[Math.min(index, Math.max(0, pending.length - 1))] || null;

  useEffect(() => {
    setIndex((value) => Math.min(value, Math.max(0, pending.length - 1)));
  }, [pending.length]);

  const decide = async (id: string, action: "approve" | "reject" | "edit" | "reopen", patch?: { statement?: string; kind?: CanonKind }) => {
    try {
      const res = await client.decide(project.id, id, action, patch);
      setProject(res.project);
    } catch (e) {
      flash((e as Error).message, true);
    }
  };

  const bulk = async (action: "approve" | "reject", ids = selected) => {
    if (!ids.length) return;
    try {
      let next = project;
      for (const id of ids) {
        const res = await client.decide(next.id, id, action);
        next = res.project;
      }
      setProject(next);
      setUndo({ ids, action });
      setSelected([]);
      flash(action === "approve" ? "선택한 설정을 맞아요 처리했습니다." : "선택한 설정을 아니에요 처리했습니다.");
    } catch (error) {
      flash((error as Error).message, true);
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
      setUndo(null);
    } catch (error) {
      flash((error as Error).message, true);
    }
  };

  return (
    <div className={`inbox-overlay inbox-${presentation}`} role="dialog" aria-labelledby="inbox-title">
      <div className="inbox-card">
        <div className="content-toolbar">
          <h2 id="inbox-title">
            {PENDING_INBOX_LABEL}
            {revalidation > 0 && <span className="inbox-badge inbox-badge-warn"> 재확인 필요 {revalidation}</span>}
          </h2>
          <div className="btn-row">
            {undo && <button className="btn btn-sm" onClick={() => void undoLast()}>방금 되돌리기</button>}
            <button className="btn btn-sm btn-ghost" onClick={onClose}>닫기</button>
          </div>
        </div>
        {pending.length === 0 || !current ? (
          <div className="empty-note">확인할 설정이 없습니다</div>
        ) : presentation === "deck" ? (
          <div
            className="inbox-deck"
            onTouchStart={(event) => { touchStartX.current = event.changedTouches[0]?.clientX ?? 0; }}
            onTouchEnd={(event) => {
              const dx = (event.changedTouches[0]?.clientX ?? 0) - touchStartX.current;
              if (dx > 48) { void decide(current.id, "approve"); setUndo({ ids: [current.id], action: "approve" }); }
              if (dx < -48) { void decide(current.id, "reject"); setUndo({ ids: [current.id], action: "reject" }); }
            }}
          >
            <p className="inbox-count">{index + 1} / {pending.length}</p>
            <div className="inbox-stack">
              {pending.slice(index, index + 3).map((candidate, offset) => (
                <div
                  key={candidate.id}
                  className="inbox-stack-card"
                  style={{
                    transform: `translateY(${offset * 10}px) scale(${1 - offset * 0.04})`,
                    zIndex: 3 - offset,
                    opacity: offset === 0 ? 1 : 0.55,
                  }}
                  aria-hidden={offset > 0}
                >
                  {offset === 0 ? (
                    <CandidateCard cand={current} spanIndex={spanIndex} onDecide={decide} />
                  ) : (
                    <div className="inbox-stack-peek" />
                  )}
                </div>
              ))}
            </div>
            <div className="btn-row">
              <button className="btn btn-sm btn-approve" onClick={() => { void decide(current.id, "approve"); setUndo({ ids: [current.id], action: "approve" }); }}>{CANDIDATE_ACTION.approve}</button>
              <button className="btn btn-sm btn-reject" onClick={() => { void decide(current.id, "reject"); setUndo({ ids: [current.id], action: "reject" }); }}>{CANDIDATE_ACTION.reject}</button>
            </div>
          </div>
        ) : (
          <div className="inbox-desktop">
            <div className="inbox-groups">
              {groups.map((group) => (
                <section key={group.key} className="inbox-group">
                  <div className="content-toolbar">
                    <h3>{group.title} · {group.items.length}</h3>
                    <button className="btn btn-sm" onClick={() => void bulk("approve", group.items.map((item) => item.id))}>묶음 {CANDIDATE_ACTION.approve}</button>
                    <button className="btn btn-sm" onClick={() => void bulk("reject", group.items.map((item) => item.id))}>묶음 {CANDIDATE_ACTION.reject}</button>
                  </div>
                  {group.items.map((candidate) => (
                    <label key={candidate.id} className="inbox-select-row">
                      <input
                        type="checkbox"
                        checked={selected.includes(candidate.id)}
                        onChange={(event) => setSelected((currentIds) => event.target.checked ? currentIds.concat(candidate.id) : currentIds.filter((id) => id !== candidate.id))}
                      />
                      <CandidateCard cand={candidate} spanIndex={spanIndex} onDecide={decide} />
                    </label>
                  ))}
                </section>
              ))}
            </div>
            {selected.length > 0 && (
              <div className="btn-row">
                <button className="btn btn-approve" onClick={() => void bulk("approve")}>선택한 {selected.length}개 {CANDIDATE_ACTION.approve}</button>
                <button className="btn btn-reject" onClick={() => void bulk("reject")}>선택한 {selected.length}개 {CANDIDATE_ACTION.reject}</button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function CandidateCard({
  cand,
  spanIndex,
  onDecide,
}: {
  cand: CanonCandidate;
  spanIndex: ReturnType<typeof buildSpanIndex>;
  onDecide: (id: string, action: "approve" | "reject" | "edit" | "reopen", patch?: { statement?: string; kind?: CanonKind }) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [draft, setDraft] = useState(cand.statement);
  const [draftKind, setDraftKind] = useState<CanonKind>(cand.kind);
  const spanText = useMemo(
    () => cand.evidence.map((id) => spanIndex.get(id)?.span).filter((sp): sp is NonNullable<typeof sp> => Boolean(sp)),
    [cand.evidence, spanIndex]
  );

  return (
    <div className={`cand candidate-card-v2 ${cand.status}`}>
      <div className="cand-head">
        <KindBadge kind={cand.kind} />
        <span className={`candidate-status ${cand.status}`}>{candidateStatusLabel(cand.status)}</span>
        <span className="cand-title">{cand.title}</span>
      </div>
      {editing ? (
        <div className="candidate-editor">
          <label className="field-group">
            <span className="label">설정 종류</span>
            <select className="field" value={draftKind} onChange={(event) => setDraftKind(event.target.value as CanonKind)}>
              {(Object.entries(CANON_KIND_LABEL) as [CanonKind, string][]).map(([kind, label]) => (
                <option key={kind} value={kind}>{label}</option>
              ))}
            </select>
          </label>
          <label className="field-group">
            <span className="label">설정 문장</span>
            <textarea className="field compact-editor" value={draft} onChange={(e) => setDraft(e.target.value)} />
          </label>
        </div>
      ) : (
        <div className="cand-statement">{cand.statement}</div>
      )}
      {spanText.length > 0 && (
        <div className={`cite-list evidence-accordion ${evidenceOpen ? "open" : ""}`}>
          {spanText.slice(0, evidenceOpen ? spanText.length : 1).map((sp) => (
            <div className="cite" key={sp.id}>
              <Coord>{sourceRef(spanIndex, sp.id)}</Coord>
              <span className="txt">{sp.text}</span>
            </div>
          ))}
          {spanText.length > 1 && <button className="text-command" onClick={() => setEvidenceOpen((value) => !value)}>{evidenceOpen ? "근거 접기" : `근거 ${spanText.length}개 보기`}</button>}
        </div>
      )}
      <div className="cand-foot">
        <span className="candidate-origin">{cand.origin === "local" ? `${FE15.ruleBased} · 문장 규칙으로 발견` : "AI 추출"} · 근거 {cand.evidence.length}개</span>
        <div className="btn-row">
          {editing ? (
            <>
              <button className="btn btn-sm btn-approve" onClick={() => { onDecide(cand.id, "edit", { statement: draft, kind: draftKind }); setEditing(false); }}>저장</button>
              <button className="btn btn-sm btn-ghost" onClick={() => { setDraft(cand.statement); setDraftKind(cand.kind); setEditing(false); }}>취소</button>
            </>
          ) : (
            <>
              <button className="btn btn-sm btn-approve" onClick={() => onDecide(cand.id, "approve")} disabled={cand.status === "approved"}>{CANDIDATE_ACTION.approve}</button>
              <button className="btn btn-sm" onClick={() => setEditing(true)}>{CANDIDATE_ACTION.edit}</button>
              <button className="btn btn-sm btn-ghost btn-reject" onClick={() => onDecide(cand.id, "reject")}>{CANDIDATE_ACTION.reject}</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
