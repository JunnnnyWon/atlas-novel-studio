"use client";

import { useState } from "react";
import { shouldSubmitOnEnter } from "@/lib/atlas2/ime";

function GateBrand({ sub }: { sub: string }) {
  return (
    <div className="gate-brand">
      <span className="wordmark"><span className="mark">ATL<b>A</b>S</span></span>
      <span className="gate-sub">{sub}</span>
    </div>
  );
}

export function AccessGate({
  onUnlock,
  error,
}: {
  onUnlock: (token: string) => void | Promise<void>;
  error?: string | null;
}) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (!token.trim() || busy) return;
    setBusy(true);
    try {
      await onUnlock(token);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="studio-gate" data-testid="access-gate">
      <div className="studio-gate-inner">
        <GateBrand sub="체험 작업실" />
        <div className="gate-copy">
          <h1>초대받은 작업실에 들어가기</h1>
          <p className="lede">운영자에게 받은 베타 접근 토큰을 입력하세요. 한 번 들어오면 이 브라우저에서는 다시 묻지 않습니다.</p>
        </div>
        <form className="gate-form" onSubmit={(event) => void submit(event)}>
          <label className="label" htmlFor="beta-token">베타 접근 토큰</label>
          <input
            id="beta-token"
            className="field"
            type="password"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            onKeyDown={(event) => { if (shouldSubmitOnEnter(event)) void submit(); }}
            placeholder="토큰을 붙여넣으세요"
            aria-label="베타 접근 토큰"
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "beta-token-error" : undefined}
            autoComplete="one-time-code"
            autoFocus
          />
          {error && <p className="inline-error" id="beta-token-error" role="alert">{error}</p>}
          <button className="btn btn-primary btn-lg btn-block" type="submit" disabled={!token.trim() || busy}>
            {busy ? <span className="spinner" /> : null}
            {busy ? "확인 중" : "들어가기"}
          </button>
        </form>
      </div>
    </div>
  );
}

export function SessionGate() {
  return (
    <div className="studio-gate">
      <div className="studio-gate-inner">
        <GateBrand sub="작가 작업실" />
        <div className="gate-copy">
          <h1>내 작품이 있는 작업실로</h1>
          <p className="lede">Google 계정으로 로그인하면 내 작품과 초대받은 작품만 보입니다.</p>
        </div>
        <a className="btn btn-primary btn-lg btn-block session-login" href="/api/auth/oidc/start">Google로 로그인</a>
        <p className="gate-legal">
          처음 로그인하면 <a href="/terms" target="_blank" rel="noreferrer">이용약관</a>과{" "}
          <a href="/privacy" target="_blank" rel="noreferrer">개인정보 처리방침</a> 동의를 받습니다.
        </p>
      </div>
    </div>
  );
}

export function NetworkErrorGate({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="studio-gate" data-testid="network-error">
      <div className="studio-gate-inner" role="alert">
        <GateBrand sub="연결 오류" />
        <div className="gate-copy">
          <h1>작업실에 연결하지 못했습니다</h1>
          <p className="lede">네트워크나 서버에 문제가 있습니다. 작품이 사라진 것은 아니니 잠시 뒤 다시 시도하세요.</p>
        </div>
        <button className="btn btn-primary btn-lg btn-block" onClick={onRetry}>다시 시도</button>
      </div>
    </div>
  );
}
