import type { ReactNode } from "react";
import Link from "next/link";
import type { Route } from "next";

export function legalContact() {
  return {
    officer: process.env.ATLAS_PRIVACY_OFFICER?.trim() || "ATLAS 운영팀",
    email: process.env.ATLAS_PRIVACY_CONTACT_EMAIL?.trim() || "",
  };
}

export function LegalPage({ title, effective, children }: { title: string; effective: string; children: ReactNode }) {
  return (
    <main className="legal-page">
      <header>
        <Link href={"/projects" as Route} className="wordmark" aria-label="ATLAS 작업실로">
          <span className="mark">ATL<b>A</b>S</span>
        </Link>
        <h1>{title}</h1>
        <p className="legal-meta">시행일 {effective}</p>
        <nav aria-label="정책 문서">
          <Link href={"/terms" as Route}>이용약관</Link>
          <Link href={"/privacy" as Route}>개인정보 처리방침</Link>
          <Link href={"/projects" as Route}>작업실로 돌아가기</Link>
        </nav>
      </header>
      {children}
    </main>
  );
}
