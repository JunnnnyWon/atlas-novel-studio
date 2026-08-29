"use client";

import type { CanonKind } from "@/lib/atlas2/types";
import { CANON_KIND_LABEL } from "@/lib/atlas2/types";

export function Coord({ children }: { children: React.ReactNode }) {
  return <span className="coord">{children}</span>;
}

export function KindBadge({ kind }: { kind: CanonKind }) {
  return <span className={`badge k-${kind}`}>{CANON_KIND_LABEL[kind]}</span>;
}

export function ProviderTag({ fallback }: { fallback: boolean }) {
  return fallback ? (
    <span className="badge-fallback" title="AI 대신 자동 정리 기능으로 만든 결과입니다">
      규칙 기반 분석
    </span>
  ) : (
    <span className="badge-live" title="AI 도우미가 직접 작성한 결과입니다">
      AI가 작성함
    </span>
  );
}

export function fallbackNotice(reason?: string): string {
  if (!reason) return "규칙 기반 분석";
  if (reason === "no-api-key") return "AI가 연결되지 않아 규칙 기반 분석 사용";
  return "AI 응답을 받지 못해 규칙 기반 분석 사용";
}

export function Head({ title, desc }: { title: string; desc?: string }) {
  return (
    <div className="stage-head stage-head-v2 dock-head">
      <h2>{title}</h2>
      {desc ? <p>{desc}</p> : null}
    </div>
  );
}
