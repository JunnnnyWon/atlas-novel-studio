"use client";

import { useState } from "react";

export function AccessGate({ onUnlock }: { onUnlock: (token: string) => void }) {
  const [token, setToken] = useState("");
  const submit = (event?: React.FormEvent) => {
    event?.preventDefault();
    onUnlock(token);
  };

  return (
    <div className="studio-gate">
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
        <form className="starter" onSubmit={submit}>
          <input
            type="password"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            placeholder="베타 접근 토큰"
            aria-label="베타 접근 토큰"
            autoComplete="one-time-code"
          />
          <button className="btn btn-primary" type="submit" disabled={!token.trim()}>
            들어가기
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
