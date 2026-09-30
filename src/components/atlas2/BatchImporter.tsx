"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { client, type ImportBatch, type ImportDestination } from "./client";
import type { Project } from "@/lib/atlas2/types";
import { isManuscriptFilename, manuscriptFormatError } from "@/lib/atlas2/manuscript-formats";
import { FileDropzone } from "./FileDropzone";

const BATCH_STATUS_LABEL: Record<string, string> = {
  receiving: "업로드 중", queued: "저장 대기", processing: "처리 중", ready: "저장 완료",
  partial: "일부 실패", failed: "실패", canceled: "취소됨",
};

export function BatchImporter({ project, setProject, destination, readOnly, flash, onCandidatesFound, embedded = false }: {
  embedded?: boolean;
  project: Project;
  setProject: (project: Project) => void;
  destination: ImportDestination;
  readOnly: boolean;
  flash: (message: string, error?: boolean) => void;
  onCandidatesFound?: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [fileTitles, setFileTitles] = useState<string[]>([]);
  const [keepWhole, setKeepWhole] = useState<boolean[]>([]);
  const [forceDuplicate, setForceDuplicate] = useState(false);
  const [duplicateWarning, setDuplicateWarning] = useState("");
  const [dragging, setDragging] = useState<number | null>(null);
  const [batches, setBatches] = useState<ImportBatch[]>([]);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [error, setError] = useState("");
  const hydratedSignatureRef = useRef("");
  const analysisDoneRef = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await client.listImportBatches(project.id);
      const selected = response.batches.filter((batch) => batch.destination === destination);
      setBatches(selected);
      const analysisDone = selected.reduce((sum, batch) => sum + batch.items.filter((item) => item.analysisStatus === "completed").length, 0);
      const signature = selected.map((batch) => `${batch.id}:${batch.completedFiles}:${batch.failedFiles}:${analysisDone}`).join("|");
      if (signature !== hydratedSignatureRef.current) {
        hydratedSignatureRef.current = signature;
        const latest = await client.getProject(project.id);
        setProject(latest.project);
        if (analysisDoneRef.current != null && analysisDone > analysisDoneRef.current && latest.project.candidates.some((candidate) => candidate.status === "pending")) {
          onCandidatesFound?.();
        }
      }
      analysisDoneRef.current = analysisDone;
    } catch {
      // A transient poll failure must not discard the visible batch state.
    }
  }, [destination, onCandidatesFound, project.id, setProject]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const active = batches.some((batch) => ["receiving", "queued", "processing"].includes(batch.status));
    if (!active) return;
    const timer = window.setInterval(() => void refresh(), 2000);
    return () => window.clearInterval(timer);
  }, [batches, refresh]);

  const selectFiles = (incoming: File[]) => {
    const sorted = incoming.slice().sort((a, b) => a.name.localeCompare(b.name, "ko", { numeric: true }));
    const total = sorted.reduce((sum, file) => sum + file.size, 0);
    const unsupported = sorted.find((file) => !isManuscriptFilename(file.name));
    if (sorted.length > 50) { setError("한 번에 파일 50개까지 가져올 수 있습니다."); return; }
    if (total > 200 * 1024 * 1024) { setError("전체 파일 크기는 200MB까지입니다."); return; }
    if (unsupported) { setError(manuscriptFormatError(unsupported.name)); return; }
    setFiles(sorted);
    setFileTitles(sorted.map((file) => file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim()));
    setKeepWhole(sorted.map(() => false));
    const names = new Map<string, number>();
    for (const file of sorted) names.set(`${file.name}:${file.size}`, (names.get(`${file.name}:${file.size}`) || 0) + 1);
    const dupes = [...names.values()].some((count) => count > 1);
    setDuplicateWarning(dupes ? "같은 이름·크기 파일이 있습니다. 중복이면 건너뛰거나, 아래 저장 시 강제로 넣을 수 있습니다." : "");
    setError("");
    setProgress({ done: 0, total: sorted.length });
  };

  const reorder = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0) return;
    const move = <T,>(items: T[]) => {
      const next = items.slice();
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    };
    setFiles((current) => move(current));
    setFileTitles((current) => move(current));
    setKeepWhole((current) => move(current));
  };

  const upload = async (analyzeAfter: boolean) => {
    if (!files.length) return;
    setUploading(true);
    try {
      const created = await client.createImportBatch(
        project.id,
        destination,
        files,
        (done, total) => setProgress({ done, total }),
        { titles: fileTitles, forceDuplicate, keepWhole },
      );
      setFiles([]);
      setFileTitles([]);
      setKeepWhole([]);
      if (inputRef.current) inputRef.current.value = "";
      flash(`${progress.total || files.length}개 파일을 저장 대기열에 넣었습니다.`);
      await refresh();
      if (analyzeAfter) await client.analyzeImportBatch(project.id, created.batch.id).then(() => refresh()).catch((error) => flash(error.message, true));
    } catch (uploadError) {
      const message = (uploadError as Error).message;
      if (message.includes("이미 저장") || message.includes("건너뛰")) setForceDuplicate(true);
      setError(message);
    } finally { setUploading(false); }
  };
  const moveFile = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= files.length) return;
    reorder(index, target);
  };

  return (
    <section className={`batch-importer ${embedded ? "embedded" : ""}`}>
      {!embedded && (
        <div className="content-toolbar">
          <h2>{destination === "manuscript" ? "원고 파일로 회차 추가" : "파일로 자료 추가"}</h2>
          <span className="conf">최대 50개 · 전체 200MB</span>
        </div>
      )}
      {!readOnly && <FileDropzone inputRef={inputRef} onFiles={selectFiles} onReject={setError}
        multiple compact disabled={uploading} state={error ? "error" : uploading ? "loading" : files.length ? "ready" : "idle"}
        title={destination === "manuscript" ? "원고 파일을 끌어 놓으세요" : "자료 파일을 끌어 놓으세요"} detail="TXT · Markdown · Word · PDF · HWPX, 최대 50개·200MB. 한 파일에 여러 화가 있으면 회차로 나눕니다.">
        {files.length > 0 && <div className="file-preview"><b>{files.length}개 선택됨</b><span>{(files.reduce((sum, file) => sum + file.size, 0) / 1024 / 1024).toFixed(1)}MB · 파일명 자연 순서</span></div>}
        {error && <div className="inline-error" role="alert">{error}</div>}
      </FileDropzone>}
      {!readOnly && files.length > 0 && (
        <div className="selected-files" aria-label="가져올 파일 순서">
          {files.map((file, index) => (
            <div key={`${file.name}-${file.lastModified}-${index}`} draggable onDragStart={() => setDragging(index)} onDragOver={(event) => event.preventDefault()} onDrop={() => {
              if (dragging == null) return;
              reorder(dragging, index);
              setDragging(null);
            }}>
              <span><b>{index + 1}</b>
                <input className="field" value={fileTitles[index] ?? file.name.replace(/\.[^.]+$/, "")} onChange={(event) => setFileTitles((current) => current.map((title, titleIndex) => titleIndex === index ? event.target.value : title))} aria-label={`${file.name} 회차 제목`} />
                {file.name}
              </span>
              <div>
                <label><input type="checkbox" checked={Boolean(keepWhole[index])} onChange={(event) => setKeepWhole((current) => current.map((value, valueIndex) => valueIndex === index ? event.target.checked : value))} />한 회차로 유지</label>
                <button className="icon-command" title="위로 이동" onClick={() => moveFile(index, -1)} disabled={index === 0}>↑</button>
                <button className="icon-command" title="아래로 이동" onClick={() => moveFile(index, 1)} disabled={index === files.length - 1}>↓</button>
                <button className="icon-command danger" title="목록에서 빼기" onClick={() => {
                  setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index));
                  setFileTitles((current) => current.filter((_, itemIndex) => itemIndex !== index));
                  setKeepWhole((current) => current.filter((_, itemIndex) => itemIndex !== index));
                }}>×</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {duplicateWarning && <p className="inline-warning" role="status">{duplicateWarning}</p>}
      {!readOnly && files.length > 0 && <div className="batch-actions">
        <span>{uploading ? `${progress.done}/${progress.total} 업로드됨` : "저장 후 분석은 따로 시작할 수 있습니다."}</span>
        <button className="btn" onClick={() => void upload(false)} disabled={uploading}>{uploading ? <span className="spinner" /> : "원고만 저장"}</button>
        <button className="btn btn-primary" onClick={() => void upload(true)} disabled={uploading}>{uploading ? <span className="spinner" /> : "저장 후 설정 찾기"}</button>
      </div>}
      {batches.slice(0, 5).map((batch) => {
        const analysisDone = batch.items.filter((item) => item.analysisStatus === "completed").length;
        const analysisFailed = batch.items.filter((item) => item.analysisStatus === "failed").length;
        const canAnalyze = batch.items.some((item) => item.importStatus === "completed" && ["not_requested", "failed"].includes(item.analysisStatus));
        return <div className="batch-row" key={batch.id}>
          <div className="batch-row-head"><strong>{new Date(batch.createdAt).toLocaleString("ko-KR")}</strong><span className={`batch-status ${batch.status}`}>{BATCH_STATUS_LABEL[batch.status] || batch.status}</span></div>
          <div className="batch-meter"><span style={{ width: `${Math.round(((batch.completedFiles + batch.failedFiles) / batch.totalFiles) * 100)}%` }} /></div>
          <p>{batch.completedFiles}/{batch.totalFiles} 저장 · {batch.totalCharacters.toLocaleString()}자{analysisDone ? ` · ${analysisDone}개 분석 완료` : ""}{analysisFailed ? ` · ${analysisFailed}개 분석 실패` : ""}</p>
          <div className="batch-items">
            {batch.items.map((item) => <div key={item.id}><span>{item.title}</span><small>{item.error || item.analysisError || (item.importStatus === "completed" ? `${item.characterCount.toLocaleString()}자 저장됨` : item.importStatus)}</small></div>)}
          </div>
          {!readOnly && <div className="batch-actions">
            {canAnalyze && <button className="btn btn-sm" onClick={() => void client.analyzeImportBatch(project.id, batch.id).then(() => refresh()).catch((e) => flash(e.message, true))}>전체 분석 시작</button>}
            {batch.failedFiles > 0 || analysisFailed > 0 ? <button className="btn btn-sm" onClick={() => void client.retryImportBatch(project.id, batch.id).then(() => refresh())}>실패 항목 재시도</button> : null}
            {["receiving", "queued", "processing"].includes(batch.status) && <button className="btn btn-sm btn-ghost" onClick={() => void client.cancelImportBatch(project.id, batch.id).then(() => refresh())}>취소</button>}
          </div>}
        </div>;
      })}
    </section>
  );
}
