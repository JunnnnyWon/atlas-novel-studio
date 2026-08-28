"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import {
  DEFAULT_FAQ_OPEN,
  LANDING_FAQS,
  METHOD_PARTS,
  PROJECT_MANAGER_PATH,
  WORK_CASES,
  toggleFaq,
} from "@/lib/atlas2/landing-ui";
import { applyStudioTheme, parseStudioTheme, STUDIO_THEME_KEY, type StudioTheme } from "@/lib/atlas2/studio-copy";
import { MagneticButton } from "./MagneticButton";
import { CustomCursor } from "./CustomCursor";
import { ParticleField } from "./ParticleField";
import { ThemeToggle } from "./ThemeToggle";

const PROOF = [
  {
    title: "근거가 먼저입니다",
    body: "모든 설정 후보에 원문 좌표가 붙습니다. 출처가 바뀌면 다시 확인해야 합니다.",
    image: "/landing/work-canon.jpg",
  },
  {
    title: "작가가 마지막입니다",
    body: "모델은 제안만 합니다. 원고와 설정은 작가가 고르기 전에 바뀌지 않습니다.",
    image: "/landing/work-draft.jpg",
  },
  {
    title: "키가 없어도 열립니다",
    body: "모델이 없으면 규칙 기반 분석으로 전환되고, 그 사실을 화면에 그대로 보여줍니다.",
    image: "/landing/proof-studio.jpg",
  },
  {
    title: "한 작품에 집중합니다",
    body: "테넌트와 작품 단위로 저장합니다. 다른 작품의 설정이 섞이지 않습니다.",
    image: "/landing/proof-light.jpg",
  },
];

export default function Landing({
  sessionUser,
}: {
  sessionUser: { email: string | null; displayName: string | null } | null;
}) {
  const router = useRouter();
  const [openFaq, setOpenFaq] = useState(DEFAULT_FAQ_OPEN);
  const [isDesktop, setIsDesktop] = useState(true);
  const [theme, setTheme] = useState<StudioTheme>("light");
  const heroTitleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    setIsDesktop(window.matchMedia("(pointer: fine)").matches);
  }, []);

  useEffect(() => {
    const next = parseStudioTheme(window.localStorage.getItem(STUDIO_THEME_KEY));
    setTheme(next);
    applyStudioTheme(next);
  }, []);

  useEffect(() => {
    const title = heroTitleRef.current;
    if (!title) return;
    title.querySelectorAll(".word").forEach((word, index) => {
      (word as HTMLElement).style.setProperty("--word-index", String(index));
    });
  }, []);

  const goProjects = () => router.push(PROJECT_MANAGER_PATH as Route);

  const go = (id: string) => {
    window.requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  return (
    <div className="landing-page-v2" data-theme={theme} data-scroll-container>
      {isDesktop && <CustomCursor />}
      <a className="skip-link" href="#landing-main">본문으로 건너뛰기</a>

      <header className="landing-nav-float">
        <nav className="landing-nav-pill" aria-label="랜딩">
          <a href="#about">소개</a>
          <a href="#work">작업</a>
          <strong className="nav-brand">ATLAS</strong>
          <a href="#services">방식</a>
          <a href={PROJECT_MANAGER_PATH}>내 작품</a>
          <ThemeToggle theme={theme} onThemeChange={setTheme} className="theme-toggle" />
        </nav>
      </header>

      <main id="landing-main">
        <section className="hero-immersive" id="top">
          <ParticleField />
          <div className="hero-scene">
            <div className="hero-focal">
              <h1 ref={heroTitleRef} className="hero-title-split">
                <span className="line">
                  <span className="word">쓴</span>
                  <span className="word">문장이</span>
                </span>
                <span className="line">
                  <span className="word gradient-text">기준</span>
                  <span className="word">이</span>
                  <span className="word">됩니다</span>
                </span>
              </h1>
              <p className="hero-subtitle">자료에 없는 설정은 만들지 않습니다</p>
              <div className="hero-cta">
                <MagneticButton className="btn-hero-primary" onClick={goProjects}>
                  내 작품
                </MagneticButton>
                <button
                  type="button"
                  className="btn-hero-ghost"
                  onClick={() => go("about")}
                >
                  소개 보기
                </button>
              </div>
            </div>
          </div>
        </section>

        <section className="landing-about-v2" id="about" data-scroll-section>
          <div className="about-grid">
            <div className="about-kicker">소개</div>
            <h2 className="about-title">
              원고와 기획을 근거로<br />
              설정을 정리하는<br />
              <span className="gradient-text">창작 작업실</span>
            </h2>
            <div className="about-principles">
              <div className="principle-card">
                <span className="principle-number">01</span>
                <p>작가가 고르기 전에는<br />설정이 아닙니다</p>
              </div>
              <div className="principle-card">
                <span className="principle-number">02</span>
                <p>원문 좌표가 없는<br />문장은 쓰지 않습니다</p>
              </div>
              <div className="principle-card">
                <span className="principle-number">03</span>
                <p>모델은 제안만 하고<br />원고를 바꾸지 않습니다</p>
              </div>
              <div className="principle-card">
                <span className="principle-number">04</span>
                <p>키가 없으면 규칙 기반 분석으로<br />정직하게 전환합니다</p>
              </div>
            </div>
          </div>
        </section>

        <section className="landing-work-v2" id="work" data-scroll-section>
          <div className="work-header">
            <span className="section-kicker">작업</span>
            <h2 className="section-title-massive">Use Cases</h2>
          </div>
          <div className="bento-grid">
            {WORK_CASES.map((item, index) => (
              <article
                key={item.title}
                className={`bento-item ${index === 0 ? "bento-large" : index === 1 ? "bento-medium" : "bento-small"}`}
              >
                <div className="bento-visual">
                  <Image
                    src={item.image}
                    alt=""
                    fill
                    sizes="(max-width: 768px) 100vw, 50vw"
                    style={{ objectFit: "cover" }}
                  />
                  <div className="bento-overlay" />
                </div>
                <div className="bento-content">
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="landing-services-v2" id="services" data-scroll-section>
          <div className="services-header">
            <span className="section-kicker">방식</span>
            <h2 className="services-lead">자료, 채택, 점검.<br />따로 놀지 않게.</h2>
          </div>
          <div className="services-grid">
            {METHOD_PARTS.map((item, index) => (
              <article key={item.key} className="service-card">
                <span className="service-index">{String(index + 1).padStart(2, "0")}</span>
                <h3 className="service-title">{item.title}</h3>
                <p className="service-body">{item.body}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="landing-trust-v2" id="trust" data-scroll-section>
          <h2 className="trust-title">
            새 작업실<br />
            <span className="gradient-text">익숙한 원칙</span>
          </h2>
          <div className="trust-grid">
            {PROOF.map((item) => (
              <article key={item.title} className="trust-card glass-card">
                <div className="trust-image">
                  <Image src={item.image} alt="" fill sizes="300px" style={{ objectFit: "cover" }} />
                </div>
                <div className="trust-text">
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="landing-faq-v2" id="faq" data-scroll-section>
          <div className="faq-header">
            <h2>
              같이 쓰기 전에<br />
              물어볼 것
            </h2>
            <p className="faq-lead">흔한 안내가 아니라, 작업실을 열기 전에 확인하는 질문입니다.</p>
          </div>
          <div className="faq-list">
            {LANDING_FAQS.map((item, index) => {
              const open = openFaq === index;
              return (
                <article key={item.q} className={`faq-item ${open ? "open" : ""}`}>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpenFaq(toggleFaq(openFaq, index))}
                    className="faq-question"
                  >
                    <span>{item.q}</span>
                    <span className="faq-icon" aria-hidden="true">{open ? "−" : "+"}</span>
                  </button>
                  {open && <div className="faq-answer"><p>{item.a}</p></div>}
                </article>
              );
            })}
          </div>
        </section>
      </main>

      <footer className="landing-footer-v2">
        <div className="footer-content">
          <strong className="footer-brand">ATLAS</strong>
          {sessionUser && <span className="footer-user">{sessionUser.displayName || sessionUser.email || "로그인 사용자"}</span>}
        </div>
      </footer>
    </div>
  );
}
