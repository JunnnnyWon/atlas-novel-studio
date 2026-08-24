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

export function BatchImporter({ project, setProject, destination, readOnly, flash, onCandidatesFound }: {
  project: Project;
  setProject: (project: Project) => void;
  destination: ImportDestination;
  readOnly: boolean;
  flash: (message: string, error?: boolean) => void;
  onCandidatesFound?: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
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
    setFiles(sorted); setError(""); setProgress({ done: 0, total: sorted.length });
  };

  const upload = async () => {
    if (!files.length) return;
    setUploading(true);
    try {
      const resumable = batches.find((batch) => batch.status === "receiving" && batch.items.length === files.length);
      if (resumable) {
        try {
          await client.resumeImportBatch(project.id, resumable, files, (done, total) => setProgress({ done, total }));
        } catch (resumeError) {
          if (!(resumeError as Error).message.includes("같은 파일을 다시 선택")) throw resumeError;
          await client.cancelImportBatch(project.id, resumable.id);
          await client.createImportBatch(project.id, destination, files, (done, total) => setProgress({ done, total }));
        }
      } else await client.createImportBatch(project.id, destination, files, (done, total) => setProgress({ done, total }));
      setFiles([]);
      if (inputRef.current) inputRef.current.value = "";
      flash(`${progress.total || files.length}개 파일을 저장 대기열에 넣었습니다.`);
      await refresh();
    } catch (uploadError) {
      setError((uploadError as Error).message);
    } finally { setUploading(false); }
  };
  const moveFile = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= files.length) return;
    setFiles((current) => {
      const next = current.slice();
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  return (
    <section className="batch-importer panel section-stack">
      <div className="content-toolbar">
        <div><span className="eyebrow">대량 가져오기</span><h2>{destination === "manuscript" ? "원고 회차 추가" : "참고 자료 추가"}</h2></div>
        <span className="conf">최대 50개 · 전체 200MB</span>
      </div>
      {!readOnly && <FileDropzone inputRef={inputRef} onFiles={selectFiles} onReject={setError}
        multiple compact disabled={uploading} state={error ? "error" : uploading ? "loading" : files.length ? "ready" : "idle"}
        title="TXT · Markdown · Word · PDF · HWPX" detail="파일 하나를 회차 또는 자료로 저장합니다. 한 파일에 여러 화가 있으면 회차로 나눕니다.">
        {files.length > 0 && <div className="file-preview"><b>{files.length}개 선택됨</b><span>{(files.reduce((sum, file) => sum + file.size, 0) / 1024 / 1024).toFixed(1)}MB · 파일명 자연 순서</span></div>}
        {error && <div className="inline-error" role="alert">{error}</div>}
      </FileDropzone>}
      {!readOnly && files.length > 1 && <div className="selected-files" aria-label="가져올 파일 순서">
        {files.map((file, index) => <div key={`${file.name}-${file.lastModified}`}><span><b>{index + 1}</b>{file.name}</span><div><button className="icon-command" title="위로 이동" onClick={() => moveFile(index, -1)} disabled={index === 0}>↑</button><button className="icon-command" title="아래로 이동" onClick={() => moveFile(index, 1)} disabled={index === files.length - 1}>↓</button></div></div>)}
      </div>}
      {!readOnly && files.length > 0 && <div className="batch-actions">
        <span>{uploading ? `${progress.done}/${progress.total} 업로드됨` : "저장 후 분석은 자동으로 시작되지 않습니다."}</span>
        <button className="btn btn-primary" onClick={() => void upload()} disabled={uploading}>{uploading ? <span className="spinner" /> : `${files.length}개 저장`}</button>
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
