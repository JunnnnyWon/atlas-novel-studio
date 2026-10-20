import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AdminConsole } from "@/components/admin/AdminConsole";
import { requirePlatformAdmin } from "@/lib/atlas-admin-auth";

export const dynamic = "force-dynamic";

const LOGIN_PATH = "/api/auth/oidc/start?next=%2Fadmin";

/**
 * Server gate: the console bundle and data only reach the allowlisted Google account.
 * Not signed in → Google login, then back here. Signed in as someone else → refusal page.
 */
export default async function AdminPage() {
  const cookieHeader = (await cookies()).toString();
  const auth = await requirePlatformAdmin(new Request("http://atlas.internal/admin", {
    headers: cookieHeader ? { cookie: cookieHeader } : {},
  }));
  if (!auth.ok) {
    if (auth.response.status === 401) redirect(LOGIN_PATH);
    return (
      <div className="admin-gate">
        <div className="admin-gate-card">
          <span className="admin-gate-mark" aria-hidden>!</span>
          <h1>관리자만 들어올 수 있습니다</h1>
          <p>운영 콘솔은 등록된 관리자 Google 계정으로만 열립니다. 지금 로그인한 계정은 관리자 계정이 아닙니다.</p>
          <div className="admin-gate-actions">
            <a className="admin-btn admin-btn-primary" href={LOGIN_PATH}>다른 Google 계정으로 로그인</a>
            <a className="admin-btn" href="/projects">작품 홈으로</a>
          </div>
        </div>
      </div>
    );
  }
  return <AdminConsole adminEmail={auth.actor.email} adminName={auth.actor.displayName} />;
}
