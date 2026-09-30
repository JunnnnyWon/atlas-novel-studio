"use client";

import { useState, type ReactNode, type RefObject } from "react";
import {
  MANUSCRIPT_FILE_ACCEPT,
  isManuscriptFilename,
  manuscriptFormatError,
  resolveIncomingManuscriptHandler,
} from "@/lib/atlas2/manuscript-formats";
import { Icon } from "./Icon";

export function FileDropzone({
  inputRef,
  onFile,
  onReject,
  compact = false,
  state = "idle",
  title,
  detail = "파일을 끌어 놓거나 직접 선택하세요.",
  children,
  disabled = false,
  multiple = false,
  onFiles,
  accept = MANUSCRIPT_FILE_ACCEPT,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  onFile?: (file: File) => void;
  onReject: (message: string) => void;
  compact?: boolean;
  state?: "idle" | "loading" | "ready" | "error";
  title: string;
  detail?: string;
  children?: ReactNode;
  disabled?: boolean;
  multiple?: boolean;
  onFiles?: (files: File[]) => void;
  accept?: string;
}) {
  const [dragging, setDragging] = useState(false);
  const receive = (files: FileList | null) => {
    if (!files?.length) return;
    const incoming = Array.from(files);
    const unsupported = incoming.find((file) => !isManuscriptFilename(file.name));
    if (unsupported) {
      onReject(manuscriptFormatError(unsupported.name));
      return;
    }
    const mode = resolveIncomingManuscriptHandler(multiple, incoming.length, {
      file: Boolean(onFile),
      files: Boolean(onFiles),
    });
    if (mode === "reject-multiple") {
      onReject("파일 한 개만 올릴 수 있습니다.");
      return;
    }
    if (mode === "files") onFiles?.(incoming);
    else if (incoming[0]) onFile?.(incoming[0]);
  };

  return (
    <div
      className={`file-dropzone ${compact ? "compact" : ""} ${dragging ? "dragging" : ""} ${state}`}
      onDragEnter={(event) => { event.preventDefault(); if (!disabled) setDragging(true); }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={(event) => { if (event.currentTarget === event.target) setDragging(false); }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        if (!disabled) receive(event.dataTransfer.files);
      }}
    >
      <input ref={inputRef} type="file" accept={accept} multiple={multiple} hidden onChange={(event) => receive(event.target.files)} />
      <span className="dropzone-icon" aria-hidden="true"><Icon name="upload" size={18} /></span>
      <strong>{state === "loading" ? "파일을 확인하고 있습니다" : dragging ? "여기에 놓으세요" : title}</strong>
      <span className="dropzone-detail">{detail}</span>
      <button type="button" className="btn btn-sm" onClick={() => inputRef.current?.click()} disabled={disabled || state === "loading"}>파일 선택</button>
      {children}
    </div>
  );
}
