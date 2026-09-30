"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import type { Route } from "next";
import {
  DEFAULT_FAQ_OPEN,
  LANDING_FAQS,
  METHOD_PARTS,
  PROJECT_MANAGER_PATH,
  WORK_CASES,
  toggleFaq,
} from "@/lib/atlas2/landing-ui";
import { Icon } from "./Icon";
import { ThemeToggle } from "./ThemeToggle";

const PRINCIPLES = [
  { title: "작가가 고르기 전에는 설정이 아닙니다", body: "AI가 찾은 인물·설정은 후보로만 남고, ‘맞아요’를 누른 것만 설정집에 들어갑니다." },
  { title: "근거 없는 문장은 쓰지 않습니다", body: "모든 후보와 답변에 원고의 몇 화, 몇 번째 문단인지 출처가 붙습니다." },
  { title: "AI는 제안만 하고 원고를 바꾸지 않습니다", body: "문장 다듬기는 바뀐 부분을 보여 주고, 적용은 작가가 누를 때만 일어납니다." },
  { title: "AI가 없을 때도 정직하게 동작합니다", body: "모델에 연결되지 않으면 규칙 기반 분석으로 바꾸고, 그 사실을 화면에 표시합니다." },
];

const NAV = [
  { id: "about", label: "원칙" },
  { id: "work", label: "하는 일" },
  { id: "method", label: "쓰는 방법" },
  { id: "faq", label: "자주 묻는 질문" },
];

/** A small, static preview of the studio so visitors see the product, not a slogan. */
function StudioPreview() {
  return (
    <div className="hero-preview" aria-hidden="true">
      <div className="preview-window">
        <div className="preview-bar">
          <span className="preview-dots"><i /><i /><i /></span>
          <span className="preview-title">비 오는 항구의 지도 / 3화 · 붉은 표식</span>
          <span className="preview-saved">저장됨</span>
        </div>
        <div className="preview-body">
          <aside className="preview-side">
            <span className="preview-side-head">회차 12</span>
            <span className="preview-chapter">1화 · 비 오는 항구</span>
            <span className="preview-chapter">2화 · 북쪽 등대</span>
            <span className="preview-chapter active">3화 · 붉은 표식</span>
            <span className="preview-chapter">4화 · 창고의 문</span>
          </aside>
          <div className="preview-page">
            <p>비가 내리는 항구에서 서윤은 오래된 지도 한 장을 펼쳤다. 잉크는 번져 있었지만 북쪽 등대 아래에 찍힌 <mark>붉은 표식</mark>만은 또렷했다.</p>
            <p>“이 표식, 아버지가 남긴 거야.” 서윤은 지도를 접어 코트 안주머니에 넣었다.</p>
            <p className="preview-fade">멀리서 기적 소리가 울렸다. 창고 쪽으로 걸음을 옮기며 그녀는…</p>
          </div>
          <div className="preview-panel">
            <span className="preview-panel-tab">새로 찾은 설정 <b>2</b></span>
            <div className="preview-card">
              <span className="preview-badge">복선</span>
              <strong>붉은 표식</strong>
              <p>북쪽 등대 아래의 붉은 표식은 서윤의 아버지가 남긴 것이다.</p>
              <span className="preview-cite">3화 · 1번째 문단</span>
              <div className="preview-actions"><span>아니에요</span><span className="yes">맞아요</span></div>
            </div>
            <div className="preview-card preview-card-warn">
              <span className="preview-badge warn">점검</span>
              <strong>지식 상태 충돌</strong>
              <p>1화에서 서윤은 아버지의 일을 모른다고 했습니다.</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Landing({
  sessionUser,
}: {
  sessionUser: { email: string | null; displayName: string | null } | null;
}) {
  const [openFaq, setOpenFaq] = useState(DEFAULT_FAQ_OPEN);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const userName = sessionUser ? (sessionUser.displayName || sessionUser.email || "로그인 사용자") : null;

  return (
    <div className="landing">
      <div className="hero-orb" aria-hidden="true" />
      <a className="skip-link" href="#landing-main">본문으로 건너뛰기</a>

      <header className="landing-nav" data-scrolled={scrolled ? "1" : undefined}>
        <div className="landing-nav-inner">
          <a href="#top" className="wordmark" aria-label="ATLAS 맨 위로">
            <span className="mark">ATL<b>A</b>S</span>
          </a>
          <nav className="landing-nav-links" aria-label="소개 페이지">
            {NAV.map((item) => <a key={item.id} href={`#${item.id}`}>{item.label}</a>)}
          </nav>
          <div className="landing-nav-actions">
            <ThemeToggle compact className="icon-command" />
            <Link href={PROJECT_MANAGER_PATH as Route} className="btn btn-sm btn-primary">내 작품</Link>
          </div>
        </div>
      </header>

      <main id="landing-main">
        <section className="landing-hero" id="top">
          <div className="landing-container hero-inner">
            <div className="hero-copy">
              <span className="landing-kicker">웹소설 작가를 위한 집필 작업실</span>
              <h1 className="hero-title">
                쓴 문장이<br />
                <span className="hero-accent">기준</span>이 됩니다
              </h1>
              <p className="hero-lede">
                원고를 가져오면 인물·설정·복선을 찾아 출처와 함께 정리합니다. 작가가 확인한 설정만 기준이 되고,
                새 회차가 그 기준과 어긋나면 알려 줍니다. 자료에 없는 설정은 만들지 않습니다.
              </p>
              <div className="hero-cta">
                <Link href={PROJECT_MANAGER_PATH as Route} className="btn btn-primary btn-lg">
                  내 작품 열기
                  <Icon name="chevron-down" style={{ transform: "rotate(-90deg)" }} />
                </Link>
                <a href="#method" className="btn btn-lg btn-ghost">어떻게 쓰나요?</a>
              </div>
              <p className="hero-note">TXT · Word · PDF · HWPX 원고를 그대로 넣을 수 있습니다.</p>
            </div>
            <StudioPreview />
          </div>
        </section>

        <section className="landing-section" id="about" aria-labelledby="about-title">
          <div className="landing-container">
            <header className="section-head">
              <span className="landing-kicker">원칙</span>
              <h2 id="about-title">AI가 대신 쓰지 않는 창작 보조</h2>
              <p>기획서와 원고를 근거로 설정을 정리하고, 점검과 투고까지 이어 갑니다. 무엇을 남길지는 언제나 작가가 정합니다.</p>
            </header>
            <ol className="principle-grid">
              {PRINCIPLES.map((item, index) => (
                <li key={item.title} className="principle-card">
                  <span className="principle-number">{index + 1}</span>
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="landing-section landing-section-alt" id="work" aria-labelledby="work-title">
          <div className="landing-container">
            <header className="section-head">
              <span className="landing-kicker">하는 일</span>
              <h2 id="work-title">원고, 설정집, 투고 자료를 한곳에서</h2>
            </header>
            <div className="work-grid">
              {WORK_CASES.map((item) => (
                <article key={item.title} className="work-card">
                  <div className="work-image">
                    <Image src={item.image} alt="" fill sizes="(max-width: 860px) 100vw, 33vw" style={{ objectFit: "cover" }} />
                  </div>
                  <div className="work-text">
                    <h3>{item.title}</h3>
                    <p>{item.body}</p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="landing-section" id="method" aria-labelledby="method-title">
          <div className="landing-container">
            <header className="section-head">
              <span className="landing-kicker">쓰는 방법</span>
              <h2 id="method-title">가져오고, 고르고, 점검합니다</h2>
            </header>
            <ol className="method-steps">
              {METHOD_PARTS.map((item, index) => (
                <li key={item.key} className="method-step">
                  <span className="method-index">{index + 1}</span>
                  <div>
                    <span className="method-key">{item.key}</span>
                    <h3>{item.title}</h3>
                    <p>{item.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="landing-section landing-section-alt" id="faq" aria-labelledby="faq-title">
          <div className="landing-container faq-layout">
            <header className="section-head">
              <span className="landing-kicker">자주 묻는 질문</span>
              <h2 id="faq-title">시작하기 전에 확인하세요</h2>
            </header>
            <div className="faq-list">
              {LANDING_FAQS.map((item, index) => {
                const open = openFaq === index;
                return (
                  <div key={item.q} className={`faq-item ${open ? "open" : ""}`}>
                    <h3>
                      <button
                        type="button"
                        id={`faq-q-${index}`}
                        aria-expanded={open}
                        aria-controls={`faq-a-${index}`}
                        onClick={() => setOpenFaq(toggleFaq(openFaq, index))}
                        className="faq-question"
                      >
                        <span>{item.q}</span>
                        <Icon name={open ? "close" : "plus"} />
                      </button>
                    </h3>
                    {open && <div className="faq-answer" id={`faq-a-${index}`} role="region" aria-labelledby={`faq-q-${index}`}><p>{item.a}</p></div>}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="landing-cta" aria-labelledby="cta-title">
          <div className="landing-container cta-inner">
            <div>
              <h2 id="cta-title">쓰던 원고로 바로 시작하세요</h2>
              <p>붙여넣거나 파일을 올리면 바로 이어서 쓸 수 있는 작업실이 열립니다.</p>
            </div>
            <Link href={PROJECT_MANAGER_PATH as Route} className="btn btn-primary btn-lg">내 작품으로 가기</Link>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-container footer-inner">
          <span className="wordmark"><span className="mark">ATL<b>A</b>S</span></span>
          <span className="muted">쓴 문장이 기준이 되는 창작 작업실</span>
          {userName && <span className="muted footer-user">{userName}</span>}
        </div>
      </footer>
    </div>
  );
}
