"use client";

import Link from "next/link";
import type { Route } from "next";
import { usePathname } from "next/navigation";
import { useReportWebVitals } from "next/web-vitals";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  linkAttributionOnce,
  startClientAnalytics,
  track,
  trackPageView,
} from "@/lib/atlas-client-analytics";
import {
  CONSENT_DEFINITIONS,
  ONBOARDING_QUESTIONS,
  type ConsentType,
  type SurveyQuestion,
} from "@/lib/atlas-policy";
import { Dialog } from "./Dialog";

type MeResponse = {
  authenticated: boolean;
  user?: { id?: string | null };
  consent?: {
    version: string;
    needsConsent: boolean;
    missingRequired: ConsentType[];
    current: Partial<Record<ConsentType, { granted: boolean; version: string }>>;
  } | null;
  onboarding?: { completed: boolean; skipped: boolean } | null;
  prompts?: { nps?: boolean };
};

/** Pages where writers must be able to read without being stopped by a modal. */
const UNGATED = ["/privacy", "/terms", "/admin"];

export const OPEN_FEEDBACK_EVENT = "atlas:open-feedback";
export const OPEN_PRIVACY_SETTINGS_EVENT = "atlas:open-privacy-settings";

export function openFeedback(detail: { kind?: string } = {}) {
  window.dispatchEvent(new CustomEvent(OPEN_FEEDBACK_EVENT, { detail }));
}

export function openPrivacySettings() {
  window.dispatchEvent(new CustomEvent(OPEN_PRIVACY_SETTINGS_EVENT));
}

async function postJson(url: string, body: unknown) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as { error?: string }).error || `요청 실패 (${response.status})`);
  return data;
}

export function AnalyticsRoot() {
  const pathname = usePathname() || "/";
  const [me, setMe] = useState<MeResponse | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState<{ kind?: string } | null>(null);
  const [npsDismissed, setNpsDismissed] = useState(false);
  const gated = !UNGATED.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));

  useReportWebVitals((metric) => {
    track("perf.web_vital", {
      metric: metric.name,
      value: Number(metric.value.toFixed(metric.name === "CLS" ? 4 : 0)),
      rating: (metric as { rating?: string }).rating,
      navigationType: (metric as { navigationType?: string }).navigationType,
    });
  });

  useEffect(() => {
    startClientAnalytics();
  }, []);

  useEffect(() => {
    trackPageView(pathname);
  }, [pathname]);

  const refreshMe = useCallback(async () => {
    try {
      const response = await fetch("/api/me", { credentials: "same-origin" });
      if (!response.ok) {
        setMe({ authenticated: false });
        return;
      }
      const data = await response.json() as MeResponse;
      setMe(data);
      if (data.authenticated && data.user?.id) void linkAttributionOnce(String(data.user.id));
    } catch {
      setMe({ authenticated: false });
    }
  }, []);

  useEffect(() => {
    void refreshMe();
  }, [refreshMe]);

  useEffect(() => {
    const onFeedback = (event: Event) => setFeedbackOpen((event as CustomEvent<{ kind?: string }>).detail ?? {});
    const onSettings = () => setSettingsOpen(true);
    window.addEventListener(OPEN_FEEDBACK_EVENT, onFeedback);
    window.addEventListener(OPEN_PRIVACY_SETTINGS_EVENT, onSettings);
    return () => {
      window.removeEventListener(OPEN_FEEDBACK_EVENT, onFeedback);
      window.removeEventListener(OPEN_PRIVACY_SETTINGS_EVENT, onSettings);
    };
  }, []);

  const signedIn = Boolean(me?.authenticated);
  const needsConsent = signedIn && gated && Boolean(me?.consent?.needsConsent);
  const needsOnboarding = signedIn && gated && !needsConsent
    && Boolean(me?.onboarding) && !me?.onboarding?.completed && !me?.onboarding?.skipped;
  const showNps = signedIn && gated && !needsConsent && !needsOnboarding && !npsDismissed
    && Boolean(me?.prompts?.nps) && pathname === "/projects";
  const showLauncher = signedIn && !needsConsent && !needsOnboarding && !showNps && !feedbackOpen
    && (pathname === "/projects" || pathname === "/intro");

  return (
    <>
      {needsConsent && me?.consent && (
        <ConsentDialog
          mode="gate"
          current={me.consent.current}
          onDone={() => void refreshMe()}
        />
      )}
      {settingsOpen && signedIn && me?.consent && (
        <ConsentDialog
          mode="settings"
          current={me.consent.current}
          onClose={() => setSettingsOpen(false)}
          onDone={() => { setSettingsOpen(false); void refreshMe(); }}
        />
      )}
      {needsOnboarding && <OnboardingDialog onDone={() => void refreshMe()} />}
      {showNps && <NpsDialog onClose={() => { setNpsDismissed(true); void refreshMe(); }} />}
      {feedbackOpen && signedIn && (
        <FeedbackDialog
          initialKind={feedbackOpen.kind}
          pathname={pathname}
          onClose={() => setFeedbackOpen(null)}
        />
      )}
      {showLauncher && (
        <button type="button" className="feedback-launcher btn btn-sm" data-track="feedback.launcher" onClick={() => openFeedback()}>
          의견 보내기
        </button>
      )}
    </>
  );
}

// --- Consent ---------------------------------------------------------------

function ConsentDialog({
  mode,
  current,
  onDone,
  onClose,
}: {
  mode: "gate" | "settings";
  current: Partial<Record<ConsentType, { granted: boolean }>>;
  onDone: () => void;
  onClose?: () => void;
}) {
  const [choices, setChoices] = useState<Record<ConsentType, boolean>>(() => Object.fromEntries(
    CONSENT_DEFINITIONS.map((item) => [item.type, mode === "settings" ? Boolean(current[item.type]?.granted) : Boolean(current[item.type]?.granted)]),
  ) as Record<ConsentType, boolean>);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const required = CONSENT_DEFINITIONS.filter((item) => item.required);
  const optional = CONSENT_DEFINITIONS.filter((item) => !item.required);
  const allChecked = CONSENT_DEFINITIONS.every((item) => choices[item.type]);
  const requiredOk = required.every((item) => choices[item.type]);

  useEffect(() => {
    track(mode === "gate" ? "consent.shown" : "settings.privacy_opened");
  }, [mode]);

  const submit = async () => {
    if (!requiredOk || busy) return;
    setBusy(true);
    setError("");
    try {
      await postJson("/api/me/consents", { decisions: choices, source: mode === "gate" ? "consent_gate" : "settings" });
      onDone();
    } catch (submitError) {
      setError((submitError as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const row = (item: (typeof CONSENT_DEFINITIONS)[number]) => (
    <label key={item.type} className="consent-row">
      <input
        type="checkbox"
        checked={choices[item.type]}
        disabled={mode === "settings" && item.required}
        onChange={(event) => setChoices((value) => ({ ...value, [item.type]: event.target.checked }))}
      />
      <span>
        <strong>{item.required ? "[필수] " : "[선택] "}{item.title.replace(" (선택)", "")}</strong>
        <small>{item.summary}</small>
        {item.href && <Link href={item.href as Route} target="_blank" rel="noreferrer" className="text-command">전문 보기</Link>}
      </span>
    </label>
  );

  return (
    <Dialog
      title={mode === "gate" ? "ATLAS를 시작하기 전에" : "개인정보·수집 설정"}
      description={mode === "gate"
        ? "필수 항목에 동의하면 작업실을 이용할 수 있습니다. 선택 항목은 언제든 바꿀 수 있습니다."
        : "선택 항목은 언제든 바꿀 수 있습니다. 필수 항목을 철회하려면 '의견 보내기'로 회원 탈퇴를 요청해 주세요."}
      onClose={onClose ?? (() => undefined)}
      dismissible={mode === "settings"}
      hideClose={mode === "gate"}
      testId={mode === "gate" ? "consent-gate" : "privacy-settings"}
      size="md"
      footer={(
        <>
          {error && <span className="inline-error" role="alert">{error}</span>}
          <button type="button" className="btn btn-primary" disabled={!requiredOk || busy} onClick={() => void submit()} data-testid="consent-submit">
            {busy ? <span className="spinner" /> : null}
            {mode === "gate" ? "동의하고 시작하기" : "저장"}
          </button>
        </>
      )}
    >
      <div className="consent-list" data-track-area="consent">
        {mode === "gate" && (
          <label className="consent-row consent-all">
            <input
              type="checkbox"
              checked={allChecked}
              onChange={(event) => setChoices(Object.fromEntries(CONSENT_DEFINITIONS.map((item) => [item.type, event.target.checked])) as Record<ConsentType, boolean>)}
            />
            <span><strong>전체 동의</strong><small>필수와 선택 항목에 모두 동의합니다.</small></span>
          </label>
        )}
        {required.map(row)}
        <div className="consent-divider" />
        {optional.map(row)}
      </div>
    </Dialog>
  );
}

// --- Onboarding ------------------------------------------------------------

function OnboardingDialog({ onDone }: { onDone: () => void }) {
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [busy, setBusy] = useState(false);
  const started = useMemo(() => Date.now(), []);

  useEffect(() => {
    track("onboarding.shown");
  }, []);

  const pick = (question: SurveyQuestion, value: string) => {
    setAnswers((current) => {
      if (!question.multiple) return { ...current, [question.id]: current[question.id] === value ? "" : value };
      const list = Array.isArray(current[question.id]) ? current[question.id] as string[] : [];
      return { ...current, [question.id]: list.includes(value) ? list.filter((item) => item !== value) : [...list, value] };
    });
  };
  const answered = ONBOARDING_QUESTIONS.filter((question) => {
    const value = answers[question.id];
    return Array.isArray(value) ? value.length > 0 : Boolean(value);
  }).length;

  const finish = async (skipped: boolean) => {
    setBusy(true);
    try {
      await postJson("/api/me/profile", skipped ? { skipped: true } : { answers });
      track(skipped ? "onboarding.dismissed" : "onboarding.submitted", {
        answered,
        total: ONBOARDING_QUESTIONS.length,
        seconds: Math.round((Date.now() - started) / 1000),
      });
    } catch {
      // Never block the studio on the survey.
    } finally {
      setBusy(false);
      onDone();
    }
  };

  return (
    <Dialog
      title="어떤 작가인지 알려 주세요"
      description="1분이면 끝납니다. 답변은 기능 우선순위와 맞춤 안내에만 씁니다."
      onClose={() => void finish(true)}
      testId="onboarding-survey"
      size="lg"
      footer={(
        <>
          <span className="dialog-foot-meta">{answered}/{ONBOARDING_QUESTIONS.length}개 답함</span>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void finish(true)}>나중에</button>
          <button type="button" className="btn btn-primary" disabled={busy || answered === 0} onClick={() => void finish(false)} data-testid="onboarding-submit">
            시작하기
          </button>
        </>
      )}
    >
      <div className="survey" data-track-area="onboarding">
        {ONBOARDING_QUESTIONS.map((question) => (
          <fieldset key={question.id} className="survey-question">
            <legend>{question.title}</legend>
            <div className="survey-options" role="group">
              {question.options.map((option) => {
                const value = answers[question.id];
                const selected = Array.isArray(value) ? value.includes(option.value) : value === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    className="survey-option"
                    aria-pressed={selected}
                    data-track={`onboarding.${question.id}.${option.value}`}
                    onClick={() => pick(question, option.value)}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>
    </Dialog>
  );
}

// --- Feedback --------------------------------------------------------------

const FEEDBACK_KINDS = [
  { value: "bug", label: "문제가 있어요" },
  { value: "idea", label: "이런 기능이 있으면" },
  { value: "question", label: "궁금해요" },
  { value: "praise", label: "좋았어요" },
  { value: "other", label: "기타" },
];

function FeedbackDialog({ initialKind, pathname, onClose }: { initialKind?: string; pathname: string; onClose: () => void }) {
  const [kind, setKind] = useState(FEEDBACK_KINDS.some((item) => item.value === initialKind) ? initialKind! : "idea");
  const [message, setMessage] = useState("");
  const [contactOk, setContactOk] = useState(false);
  const [state, setState] = useState<"idle" | "busy" | "sent">("idle");
  const [error, setError] = useState("");
  const projectId = pathname.split("/")[1] === "w" ? pathname.split("/")[2] : undefined;

  useEffect(() => {
    track("feedback.opened", { kind });
    // Only the opening kind matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async () => {
    if (message.trim().length < 2 || state === "busy") return;
    setState("busy");
    setError("");
    try {
      await postJson("/api/me/feedback", {
        kind,
        message,
        contactOk,
        projectId,
        path: pathname,
        context: { viewportWidth: window.innerWidth, theme: document.documentElement.dataset.theme },
      });
      setState("sent");
    } catch (submitError) {
      setError((submitError as Error).message);
      setState("idle");
    }
  };

  return (
    <Dialog
      title="의견 보내기"
      description="불편한 점, 원하는 기능, 좋았던 점 모두 좋습니다. 운영자가 직접 읽습니다."
      onClose={onClose}
      testId="feedback-dialog"
      size="md"
      footer={state === "sent" ? (
        <button type="button" className="btn btn-primary" onClick={onClose}>닫기</button>
      ) : (
        <>
          <button type="button" className="text-command dialog-foot-meta" onClick={() => { onClose(); openPrivacySettings(); }}>개인정보·수집 설정</button>
          {error && <span className="inline-error" role="alert">{error}</span>}
          <button type="button" className="btn btn-primary" disabled={message.trim().length < 2 || state === "busy"} onClick={() => void submit()} data-testid="feedback-submit">
            {state === "busy" ? <span className="spinner" /> : null}
            보내기
          </button>
        </>
      )}
    >
      {state === "sent" ? (
        <p className="feedback-thanks">고맙습니다. 보내 주신 의견을 확인하겠습니다.</p>
      ) : (
        <div className="feedback-form" data-track-area="feedback">
          <div className="segmented-control" role="radiogroup" aria-label="의견 종류">
            {FEEDBACK_KINDS.map((item) => (
              <button key={item.value} type="button" role="radio" aria-checked={kind === item.value} onClick={() => setKind(item.value)}>
                {item.label}
              </button>
            ))}
          </div>
          <textarea
            className="field"
            rows={6}
            maxLength={4000}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            placeholder="어떤 화면에서 무엇을 하려다 어떻게 됐는지 적어 주면 빨리 고칠 수 있습니다."
            aria-label="의견 내용"
            data-track-ignore
          />
          <label className="consent-row">
            <input type="checkbox" checked={contactOk} onChange={(event) => setContactOk(event.target.checked)} />
            <span><strong>답변이나 추가 질문을 이메일로 받아도 좋아요</strong></span>
          </label>
        </div>
      )}
    </Dialog>
  );
}

function NpsDialog({ onClose }: { onClose: () => void }) {
  const [score, setScore] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    track("feedback.nps_shown");
  }, []);

  const dismiss = () => {
    track("feedback.nps_dismissed");
    onClose();
  };
  const submit = async () => {
    if (score === null) return;
    setBusy(true);
    try {
      await postJson("/api/me/feedback", { kind: "nps", score, message: reason.trim() || undefined, path: "/projects" });
    } catch {
      // ignore
    } finally {
      setBusy(false);
      onClose();
    }
  };

  return (
    <Dialog
      title="ATLAS를 주변 작가에게 추천하시겠어요?"
      description="0은 전혀 아니다, 10은 꼭 추천한다입니다."
      onClose={dismiss}
      testId="nps-dialog"
      size="md"
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={dismiss}>다음에</button>
          <button type="button" className="btn btn-primary" disabled={score === null || busy} onClick={() => void submit()}>보내기</button>
        </>
      )}
    >
      <div className="nps-scale" role="radiogroup" aria-label="추천 점수" data-track-area="nps">
        {Array.from({ length: 11 }, (_, value) => (
          <button key={value} type="button" role="radio" aria-checked={score === value} onClick={() => setScore(value)}>{value}</button>
        ))}
      </div>
      {score !== null && (
        <textarea
          className="field"
          rows={3}
          maxLength={1000}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder={score >= 9 ? "어떤 점이 가장 좋았나요?" : "무엇이 아쉬웠나요? 어떻게 바뀌면 좋을까요?"}
          aria-label="점수 이유"
          data-track-ignore
        />
      )}
    </Dialog>
  );
}
