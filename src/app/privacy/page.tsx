import type { Metadata } from "next";
import { LegalPage, legalContact } from "@/components/legal/LegalPage";
import {
  ATLAS_POLICY_EFFECTIVE_DATE,
  ATLAS_POLICY_VERSION,
  LLM_TRACE_BASE_RETENTION_DAYS,
  LLM_TRACE_CONSENTED_RETENTION_DAYS,
} from "@/lib/atlas-policy";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "개인정보 처리방침 · ATLAS" };

export default function PrivacyPage() {
  const contact = legalContact();
  return (
    <LegalPage title="개인정보 처리방침" effective={ATLAS_POLICY_EFFECTIVE_DATE}>
      <p>
        ATLAS(이하 &quot;서비스&quot;)는 작가가 맡긴 정보를 서비스 제공과 개선에 필요한 만큼만 처리합니다.
        이 방침은 무엇을, 왜, 얼마나 오래, 누구와 처리하는지 설명합니다. (문서 버전 {ATLAS_POLICY_VERSION})
      </p>

      <h2>1. 수집하는 정보</h2>
      <table>
        <thead><tr><th>구분</th><th>항목</th><th>수집 방법</th></tr></thead>
        <tbody>
          <tr>
            <td>계정</td>
            <td>Google 계정 식별자, 이메일, 이메일 인증 여부, 이름, 프로필 사진 주소, 가입·최근 로그인 시각</td>
            <td>Google 로그인</td>
          </tr>
          <tr>
            <td>작품</td>
            <td>원고(회차 본문과 서식), 버전 기록, 올린 파일, 설정 자료·메모, 작품 개요, AI가 만든 설정 후보·점검 의견·답변</td>
            <td>작가가 직접 입력·업로드</td>
          </tr>
          <tr>
            <td>이용 기록</td>
            <td>
              방문한 화면과 머문 시간, 누른 버튼의 이름과 위치, 사용한 기능과 그 결과 수치(가져오기·회차 나누기·분석·점검·내보내기 등),
              작성 분량(늘어나거나 줄어든 글자 수), 붙여넣은 글자 수, 활동 시간, 접속 세션, 오류와 화면 속도 지표, AI 기능 사용량과 비용
            </td>
            <td>서비스 이용 중 자동 생성</td>
          </tr>
          <tr>
            <td>기기·접속</td>
            <td>브라우저 종류, 운영체제, 기기 유형, 화면 크기, 언어, 시간대. 서버 보안 기록의 접속 IP 주소</td>
            <td>자동 생성 (브라우저 식별 문자열 원문은 저장하지 않음)</td>
          </tr>
          <tr>
            <td>유입 경로</td>
            <td>처음·마지막으로 들어온 경로(UTM 값, 이전 사이트 도메인, 처음 연 페이지), 처음 방문 시각</td>
            <td>자동 생성</td>
          </tr>
          <tr>
            <td>설문·의견</td>
            <td>작가 유형, 경력, 집필 시간, 장르, 플랫폼, 사용 도구, 목표, 알게 된 경로, 보낸 의견과 추천 점수, 연락 동의 여부</td>
            <td>작가가 직접 응답 (설문은 선택)</td>
          </tr>
        </tbody>
      </table>
      <p>
        이용 기록·기기·유입 경로 통계에는 원고 내용을 넣지 않습니다. 글자 수 같은 숫자와 기능 이름만 남깁니다.
      </p>

      <h2>2. 이용 목적</h2>
      <ul>
        <li>작업실 제공: 로그인, 원고 저장, 버전 관리, 협업, 내보내기</li>
        <li>AI 기능 제공: 설정 찾기, 원고 점검, 문장 다듬기, 질문 답변</li>
        <li>서비스 개선과 통계: 기능 사용률, 가입·재방문 추이, 화면별 이용 흐름, 오류 분석. 통계는 개인을 알아볼 수 없는 형태로 서비스 소개·투자 유치 자료에 쓸 수 있습니다.</li>
        <li>운영과 보안: 부정 이용 방지, 장애 대응, 비용 관리, 문의 응대</li>
        <li>선택 동의한 경우: 인터뷰·설문 요청, 새 기능·이벤트 안내</li>
      </ul>

      <h2 id="ai">3. AI 처리와 국외 이전</h2>
      <p>
        AI 기능을 쓰면 해당 기능에 필요한 원고 일부와 작품 설정이 아래 모델 제공자에게 전송되어 처리됩니다. 제공자는 결과를 돌려준 뒤 각자의 정책에 따라 데이터를 처리합니다.
      </p>
      <table>
        <thead><tr><th>제공자</th><th>국가</th><th>용도</th></tr></thead>
        <tbody>
          <tr><td>Google LLC (Gemini API)</td><td>미국</td><td>설정 찾기, 원고 점검, 작품 개요</td></tr>
          <tr><td>DeepSeek</td><td>중국</td><td>문장 다듬기, 예비 처리</td></tr>
          <tr><td>Upstage (Solar API, 임베딩)</td><td>대한민국</td><td>질문 답변, 아이디어, 검색용 임베딩</td></tr>
        </tbody>
      </table>
      <p>
        전송 시점은 작가가 AI 기능을 실행할 때이며, 암호화된 통신(HTTPS)으로 보냅니다. AI 기능을 쓰지 않으면 원고는 전송되지 않습니다.
      </p>
      <p>
        서비스는 AI에 보낸 요청과 결과(원고 일부 포함)를 오류 분석과 부정 이용 대응을 위해 {LLM_TRACE_BASE_RETENTION_DAYS}일 보관한 뒤 자동 삭제합니다.
        &quot;AI 품질 개선을 위한 원고·요청 보관&quot;에 선택 동의하면 최대 {LLM_TRACE_CONSENTED_RETENTION_DAYS}일 보관해 품질 개선에 씁니다.
        작품을 삭제하거나 탈퇴하면 기간과 관계없이 함께 삭제됩니다.
      </p>

      <h2>4. 보관 기간</h2>
      <ul>
        <li>계정과 작품: 탈퇴할 때까지. 보관함으로 옮긴 작품은 30일 동안 되돌릴 수 있습니다.</li>
        <li>AI 요청 기록: 위 3번의 기간</li>
        <li>이용 기록·설문·의견: 탈퇴 후 지체 없이 파기하거나 개인을 알아볼 수 없게 가공한 통계로만 남깁니다.</li>
        <li>동의 기록: 동의 사실을 증명하기 위해 탈퇴 후 1년</li>
        <li>장애 복구용 백업: 백업 주기에 따라 일정 기간 남은 뒤 순차 삭제됩니다.</li>
        <li>법령에 따라 보관 의무가 있으면 그 기간</li>
      </ul>

      <h2>5. 쿠키와 브라우저 저장소</h2>
      <table>
        <thead><tr><th>이름</th><th>목적</th><th>기간</th></tr></thead>
        <tbody>
          <tr><td>atlas_session</td><td>로그인 유지</td><td>로그인 세션 동안</td></tr>
          <tr><td>atlas_aid</td><td>같은 브라우저의 방문을 묶어 통계 내기 (무작위 값)</td><td>400일</td></tr>
          <tr><td>atlas_sid</td><td>한 번의 접속(세션) 구분</td><td>마지막 활동 후 30분</td></tr>
          <tr><td>atlas_oidc_*</td><td>Google 로그인 보안 확인</td><td>로그인 과정 동안</td></tr>
          <tr><td>브라우저 저장소</td><td>화면 테마, 저장 전 원고 임시 보관, 유입 경로와 세션 횟수</td><td>사용자가 지울 때까지</td></tr>
        </tbody>
      </table>
      <p>광고 추적 쿠키나 외부 분석 도구는 쓰지 않습니다. 이용 기록은 서비스 자체 서버에만 저장합니다.</p>

      <h2>6. 처리 위탁</h2>
      <ul>
        <li>Oracle Cloud Infrastructure: 서버·데이터베이스·파일 보관</li>
        <li>Google LLC: 로그인(OIDC)</li>
        <li>위 3번의 AI 모델 제공자</li>
      </ul>
      <p>법령에 따른 요청이 있는 경우를 제외하고 개인정보를 제3자에게 팔거나 제공하지 않습니다.</p>

      <h2>7. 작가의 권리</h2>
      <p>
        언제든 자신의 정보 열람, 정정, 삭제, 처리 정지, 탈퇴를 요청할 수 있습니다. 선택 동의는 작업실 메뉴의 &quot;개인정보·수집 설정&quot;에서 바로 바꿀 수 있습니다.
        그 밖의 요청은 &quot;의견 보내기&quot;{contact.email ? ` 또는 ${contact.email}` : ""}로 보내 주세요. 확인 후 지체 없이 처리합니다.
      </p>
      <p>만 14세 미만은 서비스를 이용할 수 없습니다.</p>

      <h2>8. 안전성 확보 조치</h2>
      <ul>
        <li>모든 통신 암호화(HTTPS), 로그인 세션 서명과 폐기</li>
        <li>작품별 접근 권한 분리, 운영자 열람 기록 보관</li>
        <li>통계 데이터에서 원고 내용 제외, 비밀 값 저장 금지</li>
        <li>정기 백업과 복구 점검</li>
      </ul>

      <h2>9. 개인정보 보호책임자</h2>
      <p>
        {contact.officer}{contact.email ? ` · ${contact.email}` : ""}
      </p>

      <h2>10. 변경</h2>
      <p>이 방침이 바뀌면 시행 전에 서비스에서 알리고, 필수 항목이 바뀌면 다시 동의를 받습니다.</p>
    </LegalPage>
  );
}
