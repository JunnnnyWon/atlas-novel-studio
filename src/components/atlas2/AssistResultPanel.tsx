"use client";

import type { ManuscriptAssistAction, ManuscriptAssistResult } from "@/lib/atlas2/types";
import { characterDelta, inlineDiff } from "@/lib/atlas2/inline-diff";
import { ProviderTag } from "./studio-shared";

const ASSIST_LABEL: Partial<Record<ManuscriptAssistAction, string>> = {
  "polish-sentence": "문장 다듬기",
  "polish-dialogue": "대사 다듬기",
  "raise-immersion": "몰입감 높이기",
  "mobile-breath": "모바일 호흡 정리",
  "canon-conflict": "설정 충돌 확인",
  "pov-diagnose": "시점·화자 진단",
  "redundancy-diagnose": "중복·어색함 진단",
};

export type AssistSession = {
  assist: ManuscriptAssistResult | null;
  stale: boolean;
  busy: ManuscriptAssistAction | null;
  selectionText: string;
  onDismiss: () => void;
  onApply: (alternative: string) => void;
  onRetry: () => void;
};

export function AssistResultPanel({ session }: { session: AssistSession | null }) {
  if (!session?.assist) {
    return (
      <div className="dock-panel">
        <p className="dock-note">문장을 선택한 뒤 다듬기나 진단을 실행하면 결과가 여기에 열립니다.</p>
      </div>
    );
  }
  const { assist, stale, busy, selectionText, onDismiss, onApply, onRetry } = session;
  const original = assist.snapshot?.selectedText || selectionText || "";
  return (
    <div className="assist-panel panel-v2" role="dialog" aria-label="편집 제안">
      <div className="panel-title panel-title-v2">
        <h2>{ASSIST_LABEL[assist.action] || "편집 의견"}</h2>
        <div className="assist-panel-meta">
          <ProviderTag fallback={assist.provider === "local"} />
          <button
            type="button"
            className="text-command"
            data-testid="assist-dismiss"
            onClick={onDismiss}
          >
            닫기
          </button>
        </div>
      </div>
      {stale && <p className="uncertain">이 제안은 이전 선택 영역 기준입니다</p>}
      <p className={assist.available ? "cand-statement" : "uncertain"}>{assist.diagnosis}</p>
      {assist.snapshot && (
        <p className="assist-source"><span className="eyebrow">요청 원문</span>{assist.snapshot.selectedText}</p>
      )}
      {assist.canonEvidence.map((evidence) => (
        <div className="cite" key={evidence.id}><span className="coord">설정</span><span className="txt">{evidence.statement}</span></div>
      ))}
      {assist.alternatives.map((alternative, index) => {
        const delta = characterDelta(original, alternative);
        return (
          <div className="alternative" key={`alt-${assist.snapshot?.suggestionId || "live"}-${index}`}>
            <div>
              <span className="eyebrow">대안 {index + 1} · {delta >= 0 ? `+${delta}` : delta}자</span>
              <p className="inline-diff">
                {inlineDiff(original, alternative).map((part, partIndex) => (
                  part.type === "eq" ? <span key={partIndex}>{part.text}</span>
                    : part.type === "del" ? <del key={partIndex}>{part.text}</del>
                      : <ins key={partIndex}>{part.text}</ins>
                ))}
              </p>
            </div>
            <div className="btn-row">
              <button className="btn btn-approve" disabled={stale} onClick={() => onApply(alternative)}>적용</button>
              <button className="btn btn-sm" onClick={() => void navigator.clipboard.writeText(alternative)}>복사</button>
              <button className="btn btn-sm" disabled={!!busy} onClick={onRetry}>다시 제안</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
