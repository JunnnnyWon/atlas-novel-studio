"use client";

import { useCallback, useEffect, useState } from "react";
import { client } from "./client";
import { FE15 } from "@/lib/atlas2/studio-copy";

const ROLE_LABEL = { owner: "소유", writer: "작성", viewer: "보기" } as const;

export function MembersDialog({
  projectId,
  flash,
  onClose,
}: {
  projectId: string;
  flash: (message: string, error?: boolean) => void;
  onClose: () => void;
}) {
  const [members, setMembers] = useState<Array<{ id: string; email: string | null; displayName: string | null; role: "viewer" | "writer" | "owner" }>>([]);
  const [role, setRole] = useState<"viewer" | "writer" | "owner">("owner");
  const [enabled, setEnabled] = useState(true);
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"viewer" | "writer">("writer");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const response = await client.listMembers(projectId);
    setMembers(response.members);
    setRole(response.role);
    setEnabled(response.membershipsEnabled);
  }, [projectId]);

  useEffect(() => {
    void load().catch((error) => flash(error.message, true));
  }, [load, flash]);

  const invite = async () => {
    setBusy(true);
    try {
      await client.inviteMember(projectId, email.trim(), inviteRole);
      setEmail("");
      flash("초대를 보냈습니다.");
      await load();
    } catch (error) {
      flash((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  const changeRole = async (userId: string, next: "viewer" | "writer" | "owner") => {
    setBusy(true);
    try {
      await client.updateMemberRole(projectId, userId, next);
      await load();
    } catch (error) {
      flash((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (userId: string) => {
    if (!window.confirm("이 멤버를 작품에서 제거할까요?")) return;
    setBusy(true);
    try {
      await client.removeMember(projectId, userId);
      await load();
    } catch (error) {
      flash((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  const canAdmin = role === "owner";

  return (
    <div className="studio-dialog" role="dialog" aria-labelledby="members-title" data-testid="members-dialog">
      <div className="studio-dialog-card">
        <div className="content-toolbar">
          <h2 id="members-title">{FE15.membersSoon}</h2>
          <button className="btn btn-sm btn-ghost" onClick={onClose}>닫기</button>
        </div>
        {!enabled ? (
          <p className="dock-note">멤버는 서버 작품에서만 초대하고 역할을 바꿀 수 있습니다. 지금 이 작업실은 파일로 저장된 작품입니다. 실시간으로 같은 원고를 함께 고치는 기능은 이 버전 범위가 아닙니다.</p>
        ) : (
          <>
            {canAdmin && (
              <form
                className="panel panel-v2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void invite();
                }}
              >
                <label className="label" htmlFor="member-email">이메일로 초대</label>
                <input id="member-email" className="field" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="writer@example.com" aria-label="초대 이메일" />
                <select className="field" value={inviteRole} onChange={(event) => setInviteRole(event.target.value as "viewer" | "writer")} aria-label="초대 역할">
                  <option value="writer">작성</option>
                  <option value="viewer">보기</option>
                </select>
                <button className="btn btn-sm btn-primary" type="submit" disabled={busy || !email.trim()} data-testid="invite-member">
                  초대
                </button>
              </form>
            )}
            {members.length === 0 ? (
              <p className="empty-note">아직 멤버가 없습니다.</p>
            ) : (
              <ul className="stage-stack">
                {members.map((member) => (
                  <li key={member.id} className="bible-item">
                    <div className="t">{member.displayName || member.email || member.id} <span className="badge badge-spaced">{ROLE_LABEL[member.role]}</span></div>
                    {canAdmin && (
                      <div className="btn-row">
                        <select
                          className="field"
                          value={member.role}
                          aria-label={`${member.email || member.id} 역할`}
                          onChange={(event) => void changeRole(member.id, event.target.value as "viewer" | "writer" | "owner")}
                          disabled={busy}
                        >
                          <option value="owner">소유</option>
                          <option value="writer">작성</option>
                          <option value="viewer">보기</option>
                        </select>
                        <button className="btn btn-sm btn-ghost" onClick={() => void remove(member.id)} disabled={busy}>제거</button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
