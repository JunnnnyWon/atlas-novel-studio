"use client";

import { useState } from "react";
import { shouldSubmitOnEnter } from "@/lib/atlas2/ime";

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
        <div className="wordmark">
          <span className="mark">ATL<b>A</b>S</span>
          <span className="sub">체험 작업실</span>
        </div>
        <h1>
          초대받은 작업실에<br />
          <b>들어가기</b>.
        </h1>
        <p className="lede">운영자에게 받은 베타 접근 토큰을 입력하세요.</p>
        {error && <p className="inline-error" role="alert">{error}</p>}
        <form className="starter" onSubmit={(event) => void submit(event)}>
          <input
            type="password"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            onKeyDown={(event) => { if (shouldSubmitOnEnter(event)) void submit(); }}
            placeholder="베타 접근 토큰"
            aria-label="베타 접근 토큰"
            autoComplete="one-time-code"
          />
          <button className="btn btn-primary" type="submit" disabled={!token.trim() || busy}>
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
        <div className="wordmark"><span className="mark">ATL<b>A</b>S</span><span className="sub">작가 작업실</span></div>
        <h1>내 작품이 있는<br /><b>작업실로</b>.</h1>
        <p className="lede">Google 계정으로 로그인하면 내 프로젝트와 초대받은 작품만 표시됩니다.</p>
        <a className="btn btn-primary session-login" href="/api/auth/oidc/start">Google로 로그인</a>
      </div>
    </div>
  );
}

export function NetworkErrorGate({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="studio-gate" data-testid="network-error">
      <div className="studio-gate-inner">
        <h1>작업실에 연결하지 못했습니다</h1>
        <p className="lede">네트워크 오류입니다. 빈 작품 목록이 아닙니다.</p>
        <button className="btn btn-primary" onClick={onRetry}>다시 시도</button>
      </div>
    </div>
  );
}
