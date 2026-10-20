"use client";

import type { ManuscriptAssistAction, ManuscriptAssistResult } from "@/lib/atlas2/types";
import { characterDelta, inlineDiff } from "@/lib/atlas2/inline-diff";
import { writerText } from "@/lib/atlas2/studio-copy";
import { Head, ProviderTag } from "./studio-shared";
import { stripInlineMarkdown } from "@/lib/atlas2/ask-answer-format";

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
        <Head title="다듬기" desc="원고에서 고른 문장에 대한 AI 제안이 여기에 열립니다. 적용하기 전에는 원고가 바뀌지 않습니다." />
        {session?.busy ? (
          <div className="assist-loading" role="status">
            <span className="spinner" />
            {ASSIST_LABEL[session.busy] || "제안"}을 만드는 중입니다
          </div>
        ) : (
          <ol className="how-to">
            <li><strong>문장을 고릅니다</strong><span>원고에서 다듬을 문장이나 문단을 드래그해 선택합니다.</span></li>
            <li><strong>도움을 고릅니다</strong><span>아래 막대의 문장 다듬기·대사 다듬기, 또는 더보기에서 몰입감·시점·설정 충돌 점검을 누릅니다.</span></li>
            <li><strong>비교하고 적용합니다</strong><span>바뀐 부분을 확인한 뒤 적용하면 원고에 들어가고, 바로 되돌릴 수 있습니다.</span></li>
          </ol>
        )}
      </div>
    );
  }
  const { assist, stale, busy, selectionText, onDismiss, onApply, onRetry } = session;
  const original = assist.snapshot?.selectedText || selectionText || "";
  return (
    <section className="dock-panel assist-result" aria-label="편집 제안">
      <header className="assist-result-head">
        <h2>{ASSIST_LABEL[assist.action] || "편집 의견"}</h2>
        <div className="assist-result-meta">
          <ProviderTag fallback={assist.provider === "local"} />
          <button type="button" className="text-command" data-testid="assist-dismiss" onClick={onDismiss}>닫기</button>
        </div>
      </header>
      {stale && <p className="uncertain">이 제안은 이전 선택 영역 기준입니다. 원고가 바뀌어 적용할 수 없으니, 문장을 다시 선택하고 제안을 새로 받으세요.</p>}
      <p className={assist.available ? "assist-diagnosis" : "uncertain"}>{stripInlineMarkdown(writerText(assist.diagnosis))}</p>
      {assist.snapshot && (
        <blockquote className="assist-source">
          <span className="label">선택한 원문</span>
          <p>{assist.snapshot.selectedText}</p>
        </blockquote>
      )}
      {assist.canonEvidence.length > 0 && (
        <div className="cite-list">
          {assist.canonEvidence.map((evidence) => (
            <div className="cite" key={evidence.id}><span className="coord">설정</span><span className="txt">{writerText(evidence.statement)}</span></div>
          ))}
        </div>
      )}
      {assist.alternatives.map((alternative, index) => {
        const delta = characterDelta(original, alternative);
        return (
          <article className="alternative" key={`alt-${assist.snapshot?.suggestionId || "live"}-${index}`}>
            <header className="alternative-head">
              <span className="label">대안 {index + 1}</span>
              <span className="muted num">{delta === 0 ? "글자 수 같음" : delta > 0 ? `${delta}자 늘어남` : `${Math.abs(delta)}자 줄어듦`}</span>
            </header>
            <p className="inline-diff alternative-text">
              {inlineDiff(original, alternative).map((part, partIndex) => (
                part.type === "eq" ? <span key={partIndex}>{part.text}</span>
                  : part.type === "del" ? <del key={partIndex}>{part.text}</del>
                    : <ins key={partIndex}>{part.text}</ins>
              ))}
            </p>
            <div className="btn-row">
              <button type="button" className="btn btn-sm btn-primary" disabled={stale} onClick={() => onApply(alternative)}>적용</button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => void navigator.clipboard.writeText(alternative)}>복사</button>
            </div>
          </article>
        );
      })}
      <button type="button" className="btn btn-sm" disabled={!!busy} onClick={onRetry}>
        {busy ? <span className="spinner" /> : null}
        다른 제안 받기
      </button>
    </section>
  );
}
