"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { client } from "./client";
import { FE15 } from "@/lib/atlas2/studio-copy";

type Note = {
  id: string;
  chapterId: string;
  start: number;
  end: number;
  kind: "comment" | "suggestion";
  body: string;
  status: "open" | "accepted" | "dismissed";
  authorId: string;
  selectedText: string;
  createdAt: number;
};

export function ManuscriptNotes({
  projectId,
  chapterId,
  selection,
  canAccept,
  flash,
  onAccepted,
  onPrepareAccept,
  onJumpToNote,
  onNotesChange,
}: {
  projectId: string;
  chapterId: string;
  selection: { start: number; end: number; text: string } | null;
  canAccept: boolean;
  flash: (message: string, error?: boolean) => void;
  onAccepted: () => void;
  onPrepareAccept?: (note: Note) => Promise<{ contentRich?: Record<string, unknown> | null; content?: string } | null>;
  onJumpToNote?: (note: Note) => void;
  onNotesChange?: (notes: Note[]) => void;
}) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [kind, setKind] = useState<"comment" | "suggestion">("comment");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);

  const onNotesChangeRef = useRef(onNotesChange);
  onNotesChangeRef.current = onNotesChange;

  const load = useCallback(async () => {
    const response = await client.listNotes(projectId, chapterId);
    setNotes(response.notes);
    onNotesChangeRef.current?.(response.notes.filter((note) => note.status === "open"));
  }, [projectId, chapterId]);

  useEffect(() => {
    void load().catch((error) => flash(error.message, true));
  }, [load, flash]);

  const submit = async () => {
    if (!selection) {
      flash("댓글을 달 문장을 선택하세요.", true);
      return;
    }
    setBusy(true);
    try {
      await client.createNote(projectId, {
        chapterId,
        start: selection.start,
        end: selection.end,
        kind,
        body,
      });
      setBody("");
      flash(kind === "suggestion" ? "제안을 남겼습니다." : "댓글을 남겼습니다.");
      await load();
    } catch (error) {
      flash((error as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  const openNotes = notes.filter((note) => note.status === "open");

  return (
    <div className="panel panel-v2" data-testid="manuscript-notes">
      <div className="panel-title panel-title-v2"><h2>{FE15.comment}</h2></div>
      <p className="dock-note">원고를 바로 바꾸지 않고 문단에 의견을 남깁니다. 저장·새로고침 후에 보입니다.</p>
      <label className="label">종류</label>
      <select className="field" value={kind} onChange={(event) => setKind(event.target.value as "comment" | "suggestion")} aria-label="댓글 종류">
        <option value="comment">댓글</option>
        <option value="suggestion">제안</option>
      </select>
      <textarea
        className="field compact-textarea"
        value={body}
        onChange={(event) => setBody(event.target.value)}
        placeholder={kind === "suggestion" ? "이 문장 대신 쓸 문장" : "이 문단에 남길 의견"}
        aria-label="댓글 내용"
        id="manuscript-note-body"
      />
      <button className="btn btn-sm btn-primary" disabled={busy || !body.trim() || !selection} onClick={() => void submit()}>
        {FE15.comment} 남기기
      </button>
      {openNotes.length === 0 ? (
        <p className="empty-note">열린 댓글이 없습니다.</p>
      ) : openNotes.map((note) => (
        <div className="bible-item" key={note.id} data-testid="note-anchor">
          <div className="t">{note.kind === "suggestion" ? "제안" : "댓글"}</div>
          <button type="button" className="text-command" onClick={() => onJumpToNote?.(note)}>
            {note.selectedText ? `「${note.selectedText.slice(0, 40)}」` : `${note.start}–${note.end}`}
          </button>
          <p>{note.body}</p>
          {canAccept && (
            <div className="btn-row">
              {note.kind === "suggestion" && (
                <button className="btn btn-sm btn-approve" onClick={() => {
                  void (async () => {
                    const prepared = await onPrepareAccept?.(note);
                    if (onPrepareAccept && !prepared) {
                      flash("선택한 문장이 바뀌어 제안을 적용할 수 없습니다.", true);
                      return;
                    }
                    await client.acceptNote(projectId, note.id, prepared || undefined);
                    flash("제안을 반영했습니다.");
                    onAccepted();
                    await load();
                  })().catch((error) => {
                    flash((error as Error).message, true);
                    onAccepted();
                  });
                }}>수락</button>
              )}
              <button className="btn btn-sm btn-ghost" onClick={() => {
                void client.dismissNote(projectId, note.id)
                  .then(() => load())
                  .catch((error) => flash(error.message, true));
              }}>닫기</button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
