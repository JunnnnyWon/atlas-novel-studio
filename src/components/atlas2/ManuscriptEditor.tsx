"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import { client, ChapterVersionConflictError } from "./client";
import type {
  ManuscriptAssistAction,
  ManuscriptAssistResult,
  ManuscriptChapter,
  ManuscriptRichContent,
  Project,
} from "@/lib/atlas2/types";
import {
  canUseKeepaliveBody,
  createManuscriptFlushDedupe,
  manuscriptVersionFromKeepaliveResponse,
  SELECTION_TOOLBAR_FALLBACK_HEIGHT_PX,
  selectionToolbarOrigin,
  shouldFloatSelectionToolbar,
  shouldFlushManuscriptOnHide,
  shouldRunDebouncedAutosave,
  waitForSaveQueueOrTimeout,
} from "@/lib/atlas2/manuscript-flush";
import {
  createManuscriptEditorExtensions,
  MANUSCRIPT_FONT_OPTIONS,
  MANUSCRIPT_LINE_HEIGHT_OPTIONS,
  MANUSCRIPT_SIZE_OPTIONS,
  parseManuscriptLineHeight,
  type NoteMarkRange,
} from "@/lib/atlas2/manuscript-editor-extensions";
import { initialTipTapDoc } from "@/lib/atlas2/manuscript-plain";
import { PENDING_INBOX_LABEL } from "@/lib/atlas2/studio-copy";
import { fallbackNotice, ProviderTag } from "./studio-shared";
import { replaceAllPreservingMarks } from "@/lib/atlas2/manuscript-replace";
import { shouldSubmitOnEnter } from "@/lib/atlas2/ime";
import {
  atlasDeviceId,
  deleteLocalChapterSnapshot,
  getLocalChapterSnapshot,
  putLocalChapterSnapshot,
} from "@/lib/atlas2/local-recovery";
import { ConflictDialog, type ConflictSides } from "./ConflictDialog";
import { ManuscriptNotes } from "./ManuscriptNotes";
import { FE15 } from "@/lib/atlas2/studio-copy";
import { inlineDiff, characterDelta } from "@/lib/atlas2/inline-diff";
import { locateExcerpt } from "@/lib/atlas2/excerpt-locate";
import type { ReviewIssue } from "@/lib/atlas2/types";

const ASSIST_EDIT: { key: ManuscriptAssistAction; label: string }[] = [
  { key: "polish-sentence", label: "문장 다듬기" },
  { key: "polish-dialogue", label: "대사 다듬기" },
  { key: "raise-immersion", label: "몰입감 높이기" },
  { key: "mobile-breath", label: "모바일 호흡 정리" },
];
const ASSIST_CHECK: { key: ManuscriptAssistAction; label: string }[] = [
  { key: "canon-conflict", label: "설정 충돌 확인" },
  { key: "pov-diagnose", label: "시점·화자 진단" },
  { key: "redundancy-diagnose", label: "중복·어색함 진단" },
];
const ASSIST_ACTIONS = [...ASSIST_EDIT, ...ASSIST_CHECK];

const BLOCK_SEPARATOR = "\n";
const PANE_WIDTH_KEY = "atlas-manuscript-pane-width";
const DEFAULT_PANE_WIDTH = 760;
const LINE_HEIGHT_CUSTOM = "__custom__";

export type LiveDraft = { chapterId: string; title: string; content: string };

type EditorSelection = {
  start: number;
  end: number;
  text: string;
  from: number;
  to: number;
};

function readPaneSize(key: string, fallback: number) {
  if (typeof window === "undefined") return fallback;
  const raw = window.localStorage.getItem(key);
  const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 120 ? parsed : fallback;
}

function editorPlainText(editor: Editor | null): string {
  if (!editor) return "";
  return editor.getText({ blockSeparator: BLOCK_SEPARATOR });
}

function selectionFromEditor(editor: Editor | null): EditorSelection | null {
  if (!editor) return null;
  const { from, to } = editor.state.selection;
  if (from === to) return null;
  const start = editor.state.doc.textBetween(0, from, BLOCK_SEPARATOR).length;
  const text = editor.state.doc.textBetween(from, to, BLOCK_SEPARATOR);
  return { start, end: start + text.length, text, from, to };
}

function richContentEqual(a: ManuscriptRichContent | null | undefined, b: ManuscriptRichContent | null | undefined) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function AlignIcon({ align }: { align: "left" | "center" | "right" }) {
  const widths = [14, 10, 14];
  const xFor = (width: number) => (align === "left" ? 1 : align === "right" ? 15 - width : (16 - width) / 2);
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      {widths.map((width, index) => (
        <rect key={index} x={xFor(width)} y={2 + index * 4} width={width} height="2" rx="0.5" fill="currentColor" />
      ))}
    </svg>
  );
}

function FirstLineIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="6" y="2" width="9" height="2" rx="0.5" fill="currentColor" />
      <rect x="1" y="7" width="14" height="2" rx="0.5" fill="currentColor" />
      <rect x="1" y="12" width="14" height="2" rx="0.5" fill="currentColor" />
    </svg>
  );
}

function UndoIcon({ direction }: { direction: "undo" | "redo" }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style={direction === "redo" ? { transform: "scaleX(-1)" } : undefined}>
      <path fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" d="M4 7h7a3 3 0 0 1 0 6H8" />
      <path fill="currentColor" d="M4 7 7.2 4.4v5.2Z" />
    </svg>
  );
}

function LineHeightField({ editor, readOnly }: { editor: Editor; readOnly: boolean }) {
  const rawApplied = editor.getAttributes("paragraph").lineHeight;
  const applied = rawApplied ? String(rawApplied) : "1.5";
  const isPreset = (MANUSCRIPT_LINE_HEIGHT_OPTIONS as readonly string[]).includes(applied);
  const [customOpen, setCustomOpen] = useState(!isPreset);
  const [draft, setDraft] = useState(applied);

  useEffect(() => {
    setDraft(applied);
    setCustomOpen(!isPreset);
  }, [applied, isPreset]);

  const apply = (raw: string) => {
    const parsed = parseManuscriptLineHeight(raw);
    if (!parsed) {
      setDraft(applied);
      return;
    }
    editor.chain().focus().setLineHeight(parsed).run();
    setDraft(parsed);
    setCustomOpen(!(MANUSCRIPT_LINE_HEIGHT_OPTIONS as readonly string[]).includes(parsed));
  };

  return (
    <div className="manuscript-toolbar-field manuscript-toolbar-line-height">
      <label>
        <span className="sr-only">줄간격</span>
        <select
          value={customOpen || !isPreset ? LINE_HEIGHT_CUSTOM : applied}
          disabled={readOnly}
          onChange={(event) => {
            if (event.target.value === LINE_HEIGHT_CUSTOM) {
              setCustomOpen(true);
              return;
            }
            setCustomOpen(false);
            apply(event.target.value);
          }}
        >
          {MANUSCRIPT_LINE_HEIGHT_OPTIONS.map((lineHeight) => (
            <option key={lineHeight} value={lineHeight}>{lineHeight}</option>
          ))}
          <option value={LINE_HEIGHT_CUSTOM}>직접…</option>
        </select>
      </label>
      {customOpen && (
        <label>
          <span className="sr-only">줄간격 직접 입력</span>
          <input
            type="number"
            min={1}
            max={3}
            step={0.05}
            value={draft}
            disabled={readOnly}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => apply(draft)}
            onKeyDown={(event) => {
              if (event.key === "Enter") apply(draft);
            }}
          />
        </label>
      )}
    </div>
  );
}

function ManuscriptToolbar({
  editor,
  readOnly,
  charCount,
  findOpen,
  onToggleFind,
  onManualSave,
  displayOpen,
  formatOpen,
  onToggleDisplay,
  onToggleFormat,
}: {
  editor: Editor | null;
  readOnly: boolean;
  charCount: number;
  findOpen: boolean;
  onToggleFind: () => void;
  onManualSave: () => void;
  displayOpen: boolean;
  formatOpen: boolean;
  onToggleDisplay: () => void;
  onToggleFormat: () => void;
}) {
  if (!editor) return null;
  const currentFont = editor.getAttributes("textStyle").fontFamily || MANUSCRIPT_FONT_OPTIONS[0].value;
  const currentSize = editor.getAttributes("textStyle").fontSize || "20px";

  return (
    <div className="manuscript-toolbar-host">
    <div className="manuscript-toolbar" role="toolbar" aria-label="원고 도구" data-testid="primary-toolbar">
      <div className="manuscript-toolbar-group" aria-label="편집">
        <button type="button" className="icon-command" disabled={readOnly || !editor.can().undo()} title="실행 취소" aria-label="실행 취소" onClick={() => editor.chain().focus().undo().run()}>
          <UndoIcon direction="undo" />
        </button>
        <button type="button" className="icon-command" disabled={readOnly || !editor.can().redo()} title="다시 실행" aria-label="다시 실행" onClick={() => editor.chain().focus().redo().run()}>
          <UndoIcon direction="redo" />
        </button>
        <button type="button" className="icon-command" disabled={readOnly} aria-pressed={findOpen} onClick={onToggleFind}>찾기</button>
      </div>
      <span className="manuscript-char-count">{charCount.toLocaleString()}자</span>
      <button type="button" className="btn btn-sm" disabled={readOnly} onClick={onManualSave}>저장 지점</button>
      <button type="button" className="btn btn-sm" aria-expanded={displayOpen} onClick={onToggleDisplay}>표시 설정</button>
      <button type="button" className="btn btn-sm" aria-expanded={formatOpen} onClick={onToggleFormat}>서식</button>
    </div>
      {displayOpen && (
        <div className="toolbar-popover" role="dialog" aria-label="표시 설정">
          <label className="manuscript-toolbar-field">
            <span className="sr-only">글꼴</span>
            <select
              value={currentFont}
              disabled={readOnly}
              onChange={(event) => editor.chain().focus().setFontFamily(event.target.value).run()}
            >
              {MANUSCRIPT_FONT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <label className="manuscript-toolbar-field">
            <span className="sr-only">글자 크기</span>
            <select
              value={currentSize}
              disabled={readOnly}
              onChange={(event) => editor.chain().focus().setFontSize(event.target.value).run()}
            >
              {MANUSCRIPT_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>{size.replace("px", "")}</option>
              ))}
            </select>
          </label>
          <LineHeightField editor={editor} readOnly={readOnly} />
        </div>
      )}
      {formatOpen && (
        <div className="toolbar-popover" role="dialog" aria-label="서식">
          <div className="manuscript-toolbar-group" aria-label="강조">
            <button type="button" className="icon-command" disabled={readOnly} aria-pressed={editor.isActive("bold")} onClick={() => editor.chain().focus().toggleBold().run()}>B</button>
            <button type="button" className="icon-command" disabled={readOnly} aria-pressed={editor.isActive("italic")} onClick={() => editor.chain().focus().toggleItalic().run()}>I</button>
            <button type="button" className="icon-command" disabled={readOnly} aria-pressed={editor.isActive("underline")} onClick={() => editor.chain().focus().toggleUnderline().run()}>U</button>
            <button type="button" className="icon-command" disabled={readOnly} aria-pressed={editor.isActive("strike")} onClick={() => editor.chain().focus().toggleStrike().run()}>S</button>
          </div>
          <div className="manuscript-toolbar-group" aria-label="맞춤">
            <button type="button" className="icon-command" disabled={readOnly} title="왼쪽 맞춤" aria-label="왼쪽 맞춤" aria-pressed={editor.isActive({ textAlign: "left" })} onClick={() => editor.chain().focus().setTextAlign("left").run()}>
              <AlignIcon align="left" />
            </button>
            <button type="button" className="icon-command" disabled={readOnly} title="가운데 맞춤" aria-label="가운데 맞춤" aria-pressed={editor.isActive({ textAlign: "center" })} onClick={() => editor.chain().focus().setTextAlign("center").run()}>
              <AlignIcon align="center" />
            </button>
            <button type="button" className="icon-command" disabled={readOnly} title="오른쪽 맞춤" aria-label="오른쪽 맞춤" aria-pressed={editor.isActive({ textAlign: "right" })} onClick={() => editor.chain().focus().setTextAlign("right").run()}>
              <AlignIcon align="right" />
            </button>
          </div>
          <div className="manuscript-toolbar-group" aria-label="들여쓰기">
            <button type="button" className="icon-command" disabled={readOnly} onClick={() => {
              const indent = editor.getAttributes("paragraph").indent || "0px";
              const next = `${Math.min(160, Number.parseInt(indent, 10) + 24 || 24)}px`;
              editor.chain().focus().setParagraphIndent(next).run();
            }}>→</button>
            <button type="button" className="icon-command" disabled={readOnly} onClick={() => {
              const indent = editor.getAttributes("paragraph").indent || "0px";
              const current = Number.parseInt(indent, 10) || 0;
              if (current <= 0) editor.chain().focus().unsetParagraphIndent().run();
              else editor.chain().focus().setParagraphIndent(`${Math.max(0, current - 24)}px`).run();
            }}>←</button>
            <button type="button" className="icon-command" disabled={readOnly} title="첫 줄 들여쓰기" aria-label="첫 줄 들여쓰기" onClick={() => editor.chain().focus().setFirstLineIndent("1.5em").run()}>
              <FirstLineIcon />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function FindReplaceBar({
  editor,
  readOnly,
  onClose,
}: {
  editor: Editor | null;
  readOnly: boolean;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [replace, setReplace] = useState("");

  const findNext = () => {
    if (!editor || !query) return;
    const plain = editorPlainText(editor);
    const selected = editor.state.selection.from;
    const startPlain = editor.state.doc.textBetween(0, selected, BLOCK_SEPARATOR).length;
    const nextIndex = plain.indexOf(query, startPlain + (editor.state.selection.empty ? 0 : 1));
    const index = nextIndex >= 0 ? nextIndex : plain.indexOf(query);
    if (index < 0) return;
    focusPlainRange(editor, index, index + query.length);
  };

  const replaceOne = () => {
    if (!editor || readOnly || !query) return;
    const current = selectionFromEditor(editor);
    if (!current || current.text !== query) {
      findNext();
      return;
    }
    editor.chain().focus().insertContentAt({ from: current.from, to: current.to }, replace).run();
  };

  const replaceAll = () => {
    if (!editor || readOnly || !query) return;
    replaceAllPreservingMarks(editor, query, replace);
  };

  return (
    <div className="manuscript-find-bar">
      <input
        className="field"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => { if (shouldSubmitOnEnter(event)) findNext(); }}
        placeholder="찾을 문구"
        aria-label="찾기"
      />
      <input className="field" value={replace} onChange={(event) => setReplace(event.target.value)} placeholder="바꿀 문구" aria-label="바꾸기" />
      <button type="button" className="btn btn-sm" onClick={findNext} disabled={!query}>다음</button>
      <button type="button" className="btn btn-sm" onClick={replaceOne} disabled={readOnly || !query}>바꾸기</button>
      <button type="button" className="btn btn-sm" onClick={replaceAll} disabled={readOnly || !query}>모두</button>
      <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>닫기</button>
    </div>
  );
}

function focusPlainRange(editor: Editor, start: number, end: number) {
  let counted = 0;
  let from = 0;
  let to = 0;
  let foundFrom = false;
  editor.state.doc.descendants((node, pos) => {
    if (!node.isText || typeof node.text !== "string") return;
    const next = counted + node.text.length;
    if (!foundFrom && next > start) {
      from = pos + Math.max(0, start - counted);
      foundFrom = true;
    }
    if (foundFrom && next >= end) {
      to = pos + Math.max(0, end - counted);
      return false;
    }
    counted = next;
    return undefined;
  });
  if (!foundFrom) return;
  if (!to) to = from + Math.max(0, end - start);
  editor.chain().focus().setTextSelection({ from, to }).run();
}

export function ManuscriptEditor({
  project,
  setProject,
  chapterId,
  onAddChapter,
  busy,
  setBusy,
  flash,
  readOnly,
  onOpenInbox,
  onDraftChange,
  showTip,
  onDismissTip,
  highlightExcerpt,
  highlightHint,
  issues = [],
  reviewId,
  onIssueJump,
}: {
  project: Project;
  setProject: (project: Project) => void;
  chapterId: string | null;
  onChapterChange: (chapterId: string | null) => void;
  onAddChapter: () => void;
  busy: string | null;
  setBusy: (value: string | null) => void;
  flash: (message: string, error?: boolean) => void;
  readOnly: boolean;
  onOpenInbox: () => void;
  onDraftChange: (draft: LiveDraft | null) => void;
  showTip: boolean;
  onDismissTip: () => void;
  highlightExcerpt?: string | null;
  highlightHint?: { start?: number; end?: number; chapterId?: string } | null;
  issues?: ReviewIssue[];
  reviewId?: string;
  onIssueJump?: (issue: ReviewIssue) => void;
}) {
  const requested = chapterId
    ? project.manuscripts.find((chapter) => chapter.id === chapterId) || null
    : project.manuscripts[0] || null;
  const [activeId, setActiveId] = useState(requested?.id || "");
  const active = project.manuscripts.find((chapter) => chapter.id === activeId) || requested;
  const [title, setTitle] = useState(active?.title || "");
  const [content, setContent] = useState(active?.content || "");
  const [contentRich, setContentRich] = useState<ManuscriptRichContent | null>(active?.contentRich ?? null);
  const [version, setVersion] = useState(active?.version || 1);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error" | "offline" | "conflict">("saved");
  const [savedAt, setSavedAt] = useState<number | null>(active?.updatedAt || null);
  const [conflict, setConflict] = useState<ConflictSides | null>(null);
  const [selection, setSelection] = useState<EditorSelection | null>(null);
  const [assist, setAssist] = useState<ManuscriptAssistResult | null>(null);
  const [assistBusy, setAssistBusy] = useState<ManuscriptAssistAction | null>(null);
  const [revisionId, setRevisionId] = useState("");
  const [composing, setComposing] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [issueFilter, setIssueFilter] = useState<"all" | ReviewIssue["category"]>("all");
  const [issueResolution, setIssueResolution] = useState<Record<string, ReviewIssue["resolution"]>>({});
  const [noteMarks, setNoteMarks] = useState<NoteMarkRange[]>([]);
  const noteMarksRef = useRef<NoteMarkRange[]>([]);
  const [applyUndo, setApplyUndo] = useState<{
    from: number;
    to: number;
    original: string;
    replacement: string;
    suggestionId: string;
  } | null>(null);
  const [paneWidth, setPaneWidth] = useState(DEFAULT_PANE_WIDTH);
  const [selectionToolbar, setSelectionToolbar] = useState({ float: false, top: 0, left: 0, width: 0 });
  const writingSurfaceRef = useRef<HTMLElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef(title);
  const contentRef = useRef(content);
  const contentRichRef = useRef<ManuscriptRichContent | null>(contentRich);
  const versionRef = useRef(version);
  const activeIdRef = useRef(activeId);
  const dirtyRef = useRef(false);
  const saveQueueRef = useRef<Promise<ManuscriptChapter | null>>(Promise.resolve(null));
  const flushDedupeRef = useRef(createManuscriptFlushDedupe());
  const editorRef = useRef<Editor | null>(null);
  const assistAnchorRef = useRef<EditorSelection | null>(null);

  const extensions = useMemo(() => createManuscriptEditorExtensions({
    getNoteMarks: () => noteMarksRef.current,
  }), []);

  useEffect(() => {
    setPaneWidth(readPaneSize(PANE_WIDTH_KEY, DEFAULT_PANE_WIDTH));
  }, []);

  useEffect(() => { titleRef.current = title; }, [title]);
  useEffect(() => { contentRef.current = content; }, [content]);
  useEffect(() => { contentRichRef.current = contentRich; }, [contentRich]);
  useEffect(() => { versionRef.current = version; }, [version]);
  useEffect(() => { activeIdRef.current = activeId; }, [activeId]);
  useEffect(() => {
    onDraftChange(activeId ? { chapterId: activeId, title, content } : null);
  }, [activeId, content, onDraftChange, title]);

  const syncEditorSnapshot = useCallback((editor: Editor) => {
    const nextPlain = editorPlainText(editor);
    const nextRich = editor.getJSON() as ManuscriptRichContent;
    contentRef.current = nextPlain;
    contentRichRef.current = nextRich;
    setContent(nextPlain);
    setContentRich(nextRich);
    setSelection(selectionFromEditor(editor));
  }, []);

  const editor = useEditor({
    extensions,
    content: initialTipTapDoc(active?.content || "", active?.contentRich),
    editable: !readOnly,
    immediatelyRender: false,
    onUpdate: ({ editor: current }) => {
      syncEditorSnapshot(current);
      setAssist(null);
    },
    onSelectionUpdate: ({ editor: current }) => {
      setSelection(selectionFromEditor(current));
    },
  }, [activeId, readOnly]);

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  useEffect(() => {
    noteMarksRef.current = noteMarks;
    if (!editor) return;
    editor.view.dispatch(editor.state.tr.setMeta("noteMarks", noteMarks.map((note) => note.id).join(",")));
  }, [editor, noteMarks]);

  useEffect(() => {
    if (!editor) return;
    const selectAll = () => {
      editor.chain().focus().selectAll().run();
    };
    window.addEventListener("atlas:select-all", selectAll);
    return () => window.removeEventListener("atlas:select-all", selectAll);
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom;
    const onCompositionStart = () => setComposing(true);
    const onCompositionEnd = () => {
      setComposing(false);
      syncEditorSnapshot(editor);
    };
    dom.addEventListener("compositionstart", onCompositionStart);
    dom.addEventListener("compositionend", onCompositionEnd);
    return () => {
      dom.removeEventListener("compositionstart", onCompositionStart);
      dom.removeEventListener("compositionend", onCompositionEnd);
    };
  }, [editor, syncEditorSnapshot]);

  const loadChapter = useCallback((chapter: ManuscriptChapter) => {
    setActiveId(chapter.id);
    activeIdRef.current = chapter.id;
    setTitle(chapter.title);
    titleRef.current = chapter.title;
    setContent(chapter.content || "");
    contentRef.current = chapter.content || "";
    setContentRich(chapter.contentRich ?? null);
    contentRichRef.current = chapter.contentRich ?? null;
    setVersion(chapter.version);
    versionRef.current = chapter.version;
    setSelection(null);
    setAssist(null);
    setRevisionId("");
    setFindOpen(false);
    setSaveState("saved");
    editor?.commands.setContent(initialTipTapDoc(chapter.content || "", chapter.contentRich));
  }, [editor]);

  const patchSavedChapter = useCallback((chapterId: string, version: number, updatedAt: number) => {
    setProject({
      ...project,
      manuscripts: project.manuscripts.map((chapter) => (
        chapter.id === chapterId
          ? { ...chapter, version, updatedAt, title: titleRef.current, content: contentRef.current, contentRich: contentRichRef.current }
          : chapter
      )),
    });
  }, [project, setProject]);

  const saveNow = useCallback(async (options?: {
    checkpoint?: "ai-apply" | "manual" | "autosave-checkpoint" | "conflict-recovery";
    content?: string;
    contentRich?: ManuscriptRichContent | null;
    title?: string;
  }) => {
    const task = saveQueueRef.current.then(async () => {
      const currentChapterId = activeIdRef.current;
      if (!currentChapterId || conflict) return null;
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setSaveState("offline");
        return null;
      }
      setSaveState("saving");
      try {
        const response = await client.updateChapter(project.id, currentChapterId, {
          baseVersion: versionRef.current,
          title: options?.title ?? titleRef.current,
          content: options?.content ?? contentRef.current,
          contentRich: options?.contentRich ?? contentRichRef.current,
          checkpoint: options?.checkpoint,
          deviceId: atlasDeviceId(),
        });
        versionRef.current = response.chapter.version;
        setVersion(response.chapter.version);
        setSavedAt(response.chapter.updatedAt);
        patchSavedChapter(currentChapterId, response.chapter.version, response.chapter.updatedAt);
        await deleteLocalChapterSnapshot(project.id, currentChapterId);
        setSaveState("saved");
        return { id: currentChapterId, version: response.chapter.version, updatedAt: response.chapter.updatedAt } as ManuscriptChapter;
      } catch (error) {
        if (error instanceof ChapterVersionConflictError) {
          setSaveState("conflict");
          setConflict({
            recoveryDraftId: error.recoveryDraftId,
            localTitle: titleRef.current,
            localContent: contentRef.current,
            serverTitle: error.serverChapter.title,
            serverContent: error.serverChapter.content,
            serverVersion: error.serverChapter.version,
            localUpdatedAt: Date.now(),
            serverUpdatedAt: error.serverChapter.updatedAt,
            localDeviceId: atlasDeviceId(),
          });
          return null;
        }
        setSaveState(typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "error");
        flash((error as Error).message, true);
        return null;
      }
    });
    saveQueueRef.current = task;
    return task;
  }, [conflict, flash, patchSavedChapter, project.id]);

  const flushKeepalive = useCallback(() => {
    const queued = saveQueueRef.current;
    const task = (async () => {
      await waitForSaveQueueOrTimeout(queued);
      if (!dirtyRef.current) return;
      const currentChapterId = activeIdRef.current;
      if (!currentChapterId) return;
      const payload = {
        chapterId: currentChapterId,
        baseVersion: versionRef.current,
        title: titleRef.current,
        content: contentRef.current,
      };
      if (!flushDedupeRef.current.shouldSend(payload)) return;
      const body = {
        baseVersion: payload.baseVersion,
        title: payload.title,
        content: payload.content,
        contentRich: contentRichRef.current,
      };
      try {
        const response = await client.updateChapter(
          project.id,
          currentChapterId,
          body,
          { keepalive: canUseKeepaliveBody(JSON.stringify(body)) }
        );
        const nextVersion = manuscriptVersionFromKeepaliveResponse(response);
        if (nextVersion != null) versionRef.current = nextVersion;
      } catch {
        // Hide/unload cannot refresh UI. The next visible saveNow() uses baseVersion / conflict recovery.
      }
    })();
    saveQueueRef.current = task.then(() => null, () => null);
    return task;
  }, [project.id]);

  const dirty = Boolean(active && (
    title !== active.title
    || content !== active.content
    || !richContentEqual(contentRich, active.contentRich ?? null)
  ));
  useEffect(() => { dirtyRef.current = dirty; }, [dirty]);
  useEffect(() => {
    if (conflict) return;
    if (!shouldRunDebouncedAutosave(dirty, composing)) return;
    setSaveState("saving");
    const timer = window.setTimeout(() => void saveNow(), 1200);
    return () => window.clearTimeout(timer);
  }, [composing, conflict, content, contentRich, dirty, saveNow, title]);

  useEffect(() => {
    if (!dirty || !activeId || readOnly) return;
    void putLocalChapterSnapshot({
      projectId: project.id,
      chapterId: activeId,
      baseVersion: version,
      title,
      content,
      contentRich,
      updatedAt: Date.now(),
    });
  }, [activeId, content, contentRich, dirty, project.id, readOnly, title, version]);

  useEffect(() => {
    if (!activeId || readOnly) return;
    let cancelled = false;
    void getLocalChapterSnapshot(project.id, activeId).then((snapshot) => {
      if (cancelled || !snapshot || !dirtyRef.current && snapshot.content === contentRef.current) return;
      if (snapshot.content === contentRef.current && snapshot.title === titleRef.current) return;
      if (snapshot.baseVersion > versionRef.current) return;
      setTitle(snapshot.title);
      titleRef.current = snapshot.title;
      setContent(snapshot.content);
      contentRef.current = snapshot.content;
      setContentRich(snapshot.contentRich);
      contentRichRef.current = snapshot.contentRich;
      editorRef.current?.commands.setContent(initialTipTapDoc(snapshot.content, snapshot.contentRich));
    });
    return () => { cancelled = true; };
  }, [activeId, project.id, readOnly]);

  useEffect(() => {
    if (readOnly) return;
    void client.listRecoveryDrafts(project.id).then(({ drafts }) => {
      const open = drafts.find((draft) => draft.chapterId === activeIdRef.current);
      if (!open) return;
      return client.getRecoveryDraft(project.id, open.id).then(({ draft }) => {
        setConflict({
          recoveryDraftId: draft.id,
          localTitle: draft.title,
          localContent: draft.content,
          serverTitle: titleRef.current,
          serverContent: contentRef.current,
          serverVersion: versionRef.current,
          localUpdatedAt: draft.createdAt,
          localDeviceId: draft.deviceId,
        });
        setSaveState("conflict");
      });
    }).catch(() => undefined);
  }, [project.id, readOnly]);

  useEffect(() => {
    if (readOnly) return;
    const onVisibility = () => {
      if (!shouldFlushManuscriptOnHide({
        dirty: dirtyRef.current,
        eventType: "visibilitychange",
        visibilityState: document.visibilityState,
      })) return;
      void flushKeepalive();
    };
    const onPageHide = () => {
      if (!shouldFlushManuscriptOnHide({ dirty: dirtyRef.current, eventType: "pagehide" })) return;
      void flushKeepalive();
    };
    const warnAndSave = (event: BeforeUnloadEvent) => {
      if (!shouldFlushManuscriptOnHide({ dirty: dirtyRef.current, eventType: "beforeunload" })) return;
      void flushKeepalive();
      event.preventDefault();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", warnAndSave);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", warnAndSave);
      if (dirtyRef.current) void saveNow();
    };
  }, [flushKeepalive, readOnly, saveNow]);

  useEffect(() => {
    if (readOnly) return;
    const syncToolbar = () => {
      const vv = window.visualViewport;
      const float = shouldFloatSelectionToolbar({
        hasSelection: Boolean(selection),
        visualViewportHeight: vv?.height ?? null,
        layoutViewportHeight: window.innerHeight,
        coarsePointer: window.matchMedia("(pointer: coarse)").matches,
      });
      if (!float) {
        setSelectionToolbar((prev) => (prev.float ? { float: false, top: 0, left: 0, width: 0 } : prev));
        return;
      }
      const surface = writingSurfaceRef.current?.getBoundingClientRect();
      const origin = selectionToolbarOrigin({
        visualViewport: {
          offsetTop: vv?.offsetTop ?? 0,
          offsetLeft: vv?.offsetLeft ?? 0,
          height: vv?.height ?? window.innerHeight,
          width: vv?.width ?? window.innerWidth,
        },
        toolbarHeight: toolbarRef.current?.offsetHeight || SELECTION_TOOLBAR_FALLBACK_HEIGHT_PX,
        writingSurface: surface ? { left: surface.left, width: surface.width } : null,
      });
      setSelectionToolbar({ float: true, ...origin });
    };
    syncToolbar();
    const frame = window.requestAnimationFrame(syncToolbar);
    const vv = window.visualViewport;
    vv?.addEventListener("resize", syncToolbar);
    vv?.addEventListener("scroll", syncToolbar);
    window.addEventListener("resize", syncToolbar);
    return () => {
      window.cancelAnimationFrame(frame);
      vv?.removeEventListener("resize", syncToolbar);
      vv?.removeEventListener("scroll", syncToolbar);
      window.removeEventListener("resize", syncToolbar);
    };
  }, [readOnly, selection]);

  useEffect(() => {
    const next = chapterId
      ? project.manuscripts.find((chapter) => chapter.id === chapterId) || null
      : project.manuscripts[0] || null;
    if (!next) {
      if (activeIdRef.current) {
        setActiveId("");
        setTitle("");
        setContent("");
        setContentRich(null);
      }
      return;
    }
    if (next.id === activeIdRef.current) return;
    if (conflict) return;
    const apply = async () => {
      if (dirtyRef.current) await saveNow();
      loadChapter(next);
    };
    void apply();
  }, [chapterId, conflict, loadChapter, project.manuscripts, saveNow]);

  const startResize = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = paneWidth;
    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.max(420, Math.min(window.innerWidth - 48, startWidth + (moveEvent.clientX - startX) * 2));
      setPaneWidth(next);
      window.localStorage.setItem(PANE_WIDTH_KEY, String(Math.round(next)));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const analyze = async () => {
    if (!active || content.trim().length < 10 || !editor) return;
    const saved = dirty ? await saveNow() : active;
    if (!saved) return;
    const selectionSnapshot = selectionFromEditor(editor);
    setBusy("현재 원고 분석 중");
    try {
      const response = await client.analyzeChapter(project.id, active.id);
      setProject(response.chapter ? { ...response.project, manuscripts: response.project.manuscripts.map((item) => item.id === response.chapter!.id ? { ...item, ...response.chapter } : item) } : response.project);
      flash(
        response.fallback
          ? `${PENDING_INBOX_LABEL} ${response.candidates.length}개를 찾았어요 (${fallbackNotice(response.fallbackReason)})`
          : `AI가 ${PENDING_INBOX_LABEL} ${response.candidates.length}개를 찾았어요`
      );
      if (response.candidates.length) onOpenInbox();
      window.requestAnimationFrame(() => {
        if (!editor || !selectionSnapshot) return;
        editor.chain().focus().setTextSelection({ from: selectionSnapshot.from, to: selectionSnapshot.to }).run();
      });
    } catch (error) {
      flash((error as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  const requestAssist = async (action: ManuscriptAssistAction) => {
    if (!active || !selection || !editor) return;
    const saved = dirty ? await saveNow() : active;
    if (!saved) return;
    assistAnchorRef.current = selection;
    setAssistBusy(action);
    setAssist(null);
    try {
      const response = await client.assistManuscript(project.id, active.id, {
        action,
        start: selection.start,
        end: selection.end,
        version: versionRef.current,
      });
      setAssist(response.result);
    } catch (error) {
      flash((error as Error).message, true);
      assistAnchorRef.current = null;
    } finally {
      setAssistBusy(null);
    }
  };

  const applyAlternative = async (alternative: string) => {
    if (!editor || !assist?.snapshot || !active) return;
    const current = selectionFromEditor(editor);
    const range = current?.text === assist.snapshot.selectedText ? current : assistAnchorRef.current;
    if (!range || range.text !== assist.snapshot.selectedText) {
      flash("이 제안은 이전 선택 영역 기준입니다", true);
      return;
    }
    try {
      editor.chain().focus().insertContentAt({ from: range.from, to: range.to }, alternative).run();
      syncEditorSnapshot(editor);
      const response = await client.applyManuscriptAssist(project.id, active.id, {
        suggestionId: assist.snapshot.suggestionId,
        alternative,
        contentRich: editor.getJSON() as ManuscriptRichContent,
      });
      versionRef.current = response.chapter.version;
      setVersion(response.chapter.version);
      patchSavedChapter(active.id, response.chapter.version, response.chapter.updatedAt);
      setApplyUndo({
        from: range.from,
        to: range.from + alternative.length,
        original: assist.snapshot.selectedText,
        replacement: alternative,
        suggestionId: assist.snapshot.suggestionId,
      });
      setSelection(null);
      setAssist(null);
      assistAnchorRef.current = null;
      flash("선택한 대안을 반영하고 복원 지점을 남겼어요.");
    } catch (error) {
      editor.chain().focus().insertContentAt({ from: range.from, to: range.from + alternative.length }, assist.snapshot.selectedText).run();
      syncEditorSnapshot(editor);
      flash((error as Error).message, true);
    }
  };

  const persistIssue = async (issue: ReviewIssue, resolution: NonNullable<ReviewIssue["resolution"]>) => {
    setIssueResolution((current) => ({ ...current, [issue.id]: resolution }));
    if (!reviewId) return;
    try {
      await client.patchReviewIssue(project.id, { reviewId, issueId: issue.id, resolution });
      setProject({
        ...project,
        reviews: project.reviews.map((review) => (
          review.id === reviewId
            ? { ...review, issues: review.issues.map((item) => item.id === issue.id ? { ...item, resolution } : item) }
            : review
        )),
      });
    } catch (error) {
      flash((error as Error).message, true);
    }
  };

  const applyIssueSuggestion = async (issue: ReviewIssue) => {
    if (!editor || !issue.excerpt || !issue.suggestion) return;
    const found = locateExcerpt(editorPlainText(editor), issue.excerpt, { start: issue.start, end: issue.end });
    if (!found) {
      flash("원문에서 해당 문장을 찾지 못했습니다.", true);
      return;
    }
    focusPlainRange(editor, found.start, found.end);
    const range = selectionFromEditor(editor);
    if (!range) return;
    editor.chain().focus().insertContentAt({ from: range.from, to: range.to }, issue.suggestion).run();
    syncEditorSnapshot(editor);
    await saveNow({ checkpoint: "manual" });
    await persistIssue(issue, "resolved");
  };

  const revisions = project.manuscriptRevisions
    .filter((revision) => revision.chapterId === activeId)
    .sort((a, b) => b.createdAt - a.createdAt);
  const restoreRevision = async () => {
    const revision = revisions.find((item) => item.id === revisionId);
    if (!revision || !editor) return;
    if (!revision.contentRich) {
      flash("이 복원 지점은 서식 없이 저장된 이전 버전입니다. 본문만 복원합니다.", true);
    }
    editor.commands.setContent(initialTipTapDoc(revision.content, revision.contentRich));
    syncEditorSnapshot(editor);
    const saved = await saveNow({
      checkpoint: "manual",
      content: revision.content,
      contentRich: editor.getJSON() as ManuscriptRichContent,
    });
    if (saved) flash("선택한 버전을 복원하고 새 복원 지점을 남겼어요.");
  };
  const lastAnalyzed = active?.lastAnalyzedRevisionId
    ? project.manuscriptRevisions.find((revision) => revision.id === active.lastAnalyzedRevisionId)
    : null;
  const assistStale = Boolean(
    assist?.snapshot
    && (
      version !== assist.snapshot.chapterVersion
      || assist.snapshot.expiresAt <= Date.now()
      || (editor?.isFocused && (
        !selection
        || selection.text !== assist.snapshot.selectedText
        || selection.start !== assist.snapshot.selectionStart
        || selection.end !== assist.snapshot.selectionEnd
      ))
      || (!editor?.isFocused && assistAnchorRef.current
        && editorPlainText(editor).slice(assist.snapshot.selectionStart, assist.snapshot.selectionEnd) !== assist.snapshot.selectedText)
    ),
  );
  const saveLabel = saveState === "saving"
    ? "저장 중"
    : saveState === "offline"
      ? "오프라인"
      : saveState === "error"
        ? "저장 실패"
        : saveState === "conflict"
          ? "충돌 해결 필요"
          : `저장됨${savedAt ? ` · ${new Date(savedAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}` : ""}`;

  const resolveConflict = async (resolution: "keep-local" | "use-server" | "merged", merged?: string) => {
    if (!conflict) return;
    try {
      if (conflict.recoveryDraftId) {
        const result = await client.resolveRecoveryDraft(
          project.id,
          conflict.recoveryDraftId,
          resolution,
          resolution === "use-server"
            ? undefined
            : {
              title: conflict.localTitle,
              content: merged || conflict.localContent,
          contentRich: resolution === "merged"
            ? initialTipTapDoc(merged || conflict.localContent)
            : contentRichRef.current,
            },
        );
        if (result.chapter) {
          versionRef.current = result.chapter.version;
          setVersion(result.chapter.version);
        }
      }
      if (resolution === "use-server") {
        const latest = await client.getChapter(project.id, activeIdRef.current || "");
        setProject({ ...project, manuscripts: project.manuscripts.map((item) => item.id === latest.chapter.id ? latest.chapter : item) });
        loadChapter(latest.chapter);
      } else if (resolution === "keep-local" || resolution === "merged") {
        const latest = await client.getChapter(project.id, activeIdRef.current || "");
        setProject({ ...project, manuscripts: project.manuscripts.map((item) => item.id === latest.chapter.id ? latest.chapter : item) });
        loadChapter(latest.chapter);
      }
      setConflict(null);
      setSaveState("saved");
    } catch (error) {
      flash((error as Error).message, true);
    }
  };

  useEffect(() => {
    if (!editor || !highlightExcerpt) return;
    const found = locateExcerpt(editorPlainText(editor), highlightExcerpt, highlightHint || undefined);
    if (!found) return;
    focusPlainRange(editor, found.start, found.end);
  }, [editor, highlightExcerpt, highlightHint]);

  return (
    <section className="writing-surface" ref={writingSurfaceRef}>
      {showTip && (
        <div className="studio-empty-tip" role="status">
          <p>원고를 쓴 뒤 <b>{FE15.analyzeChapter}</b>을 누르면 {PENDING_INBOX_LABEL}이 위에 쌓입니다. 문장을 선택하면 <b>문장 다듬기</b>, <b>대사 다듬기</b>, <b>몰입감 높이기</b>도 직접 고를 수 있습니다.</p>
          <button className="btn btn-sm" onClick={onDismissTip}>닫기</button>
        </div>
      )}
      {active ? (
        <>
          <div className="writing-head">
            <input className="chapter-title-input" value={title} onChange={(event) => setTitle(event.target.value)} aria-label="회차 제목" readOnly={readOnly} />
            <div className="writing-meta">
              <span className={`save-state save-indicator-v2 ${saveState}`}>{saveLabel}</span>
            </div>
          </div>
          {issues.length > 0 && (
            <div className="issue-filter-bar">
              <div className="segmented-control" aria-label="점검 필터">
                <button type="button" aria-pressed={issueFilter === "all"} onClick={() => setIssueFilter("all")}>전체</button>
                {(["continuity", "knowledge", "style", "unsupported", "relationship"] as const).map((category) => (
                  <button key={category} type="button" aria-pressed={issueFilter === category} onClick={() => setIssueFilter(category)}>
                    {category === "continuity" ? "연속" : category === "knowledge" ? "지식" : category === "style" ? "문체" : category === "unsupported" ? "근거" : "관계"}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="manuscript-pane-host">
            {(issues.length > 0 || noteMarks.length > 0) && (
              <aside className="manuscript-gutter" aria-label="점검 표시">
                {noteMarks.map((note) => (
                  <button
                    key={note.id}
                    type="button"
                    className="gutter-mark"
                    data-testid="note-gutter-anchor"
                    onClick={() => {
                      if (!editor) return;
                      focusPlainRange(editor, note.start, note.end);
                    }}
                  >
                    {note.kind === "suggestion" ? "제안" : "댓글"}
                  </button>
                ))}
                {(issueFilter === "all" ? issues : issues.filter((issue) => issue.category === issueFilter))
                  .filter((issue) => {
                    const resolution = issueResolution[issue.id] || issue.resolution;
                    return resolution !== "ignored" && resolution !== "resolved" && resolution !== "reported";
                  })
                  .map((issue) => (
                    <div key={issue.id} className="gutter-item">
                    <button
                      type="button"
                      className={`gutter-mark gutter-${issue.severity}`}
                      onClick={() => {
                        onIssueJump?.(issue);
                        if (!editor || !issue.excerpt) return;
                        const found = locateExcerpt(editorPlainText(editor), issue.excerpt, { start: issue.start, end: issue.end });
                        if (found) focusPlainRange(editor, found.start, found.end);
                      }}
                    >
                      {issue.title}
                    </button>
                    {issue.evidence.length > 0 && <p className="dock-note">근거 {issue.evidence.length}개</p>}
                    {issue.suggestion && <p className="s suggestion-text">→ {issue.suggestion}</p>}
                    <div className="gutter-actions">
                      {issue.suggestion && (
                        <button type="button" className="text-command" onClick={() => void applyIssueSuggestion(issue)}>적용</button>
                      )}
                      <button type="button" className="text-command" onClick={() => void persistIssue(issue, "ignored")}>무시</button>
                      <button type="button" className="text-command" onClick={() => void persistIssue(issue, "resolved")}>해결됨</button>
                      <button type="button" className="text-command" onClick={() => void persistIssue(issue, "reported")}>잘못된 지적 신고</button>
                    </div>
                    </div>
                  ))}
              </aside>
            )}
            <div
              ref={paneRef}
              className="manuscript-pane"
              style={{ width: `min(100%, ${paneWidth}px)` }}
            >
              <ManuscriptToolbar
                editor={editor}
                readOnly={readOnly}
                charCount={content.length}
                findOpen={findOpen}
                onToggleFind={() => setFindOpen((value) => !value)}
                onManualSave={() => void saveNow({ checkpoint: "manual" })}
                displayOpen={displayOpen}
                formatOpen={formatOpen}
                onToggleDisplay={() => { setDisplayOpen((value) => !value); setFormatOpen(false); }}
                onToggleFormat={() => { setFormatOpen((value) => !value); setDisplayOpen(false); }}
              />
              {findOpen && <FindReplaceBar editor={editor} readOnly={readOnly} onClose={() => setFindOpen(false)} />}
              <div className="manuscript-editor-scroll">
                <EditorContent editor={editor} className="manuscript-editor manuscript-editor-v2 tiptap-manuscript" id="manuscript-editor" aria-label="원고 편집기" />
              </div>
              {!readOnly && (
                <button type="button" className="manuscript-resize-handle manuscript-resize-e" aria-label="작성면 너비 조절" onPointerDown={startResize} />
              )}
            </div>
          </div>
          {!readOnly && <div
            ref={toolbarRef}
            className={selectionToolbar.float ? "selection-tools selection-tools-float" : "selection-tools"}
            style={selectionToolbar.float ? {
              top: selectionToolbar.top,
              left: selectionToolbar.left,
              width: selectionToolbar.width,
            } : undefined}
          >
            <span>{selection ? `${selection.text.length.toLocaleString()}자 선택됨 · 원하는 편집 방식을 고르세요` : "도움을 받을 문장을 선택하세요"}</span>
            <div className="assist-groups">
              <div className="btn-row" aria-label="편집">
                {ASSIST_EDIT.map((action) => (
                  <button key={action.key} className="btn btn-sm" onClick={() => void requestAssist(action.key)} disabled={!selection || !!assistBusy}>
                    {assistBusy === action.key ? <span className="spinner" /> : action.label}
                  </button>
                ))}
                <button type="button" className="btn btn-sm" data-testid="note-from-selection" disabled={!selection} onClick={() => document.getElementById("manuscript-note-body")?.focus()}>{FE15.comment}</button>
              </div>
              <div className="btn-row" aria-label="검사">
                {ASSIST_CHECK.map((action) => (
                  <button key={action.key} className="btn btn-sm" onClick={() => void requestAssist(action.key)} disabled={!selection || !!assistBusy}>
                    {assistBusy === action.key ? <span className="spinner" /> : action.label}
                  </button>
                ))}
              </div>
            </div>
          </div>}
          {readOnly && selection && (
            <div className="selection-tools">
              <span>{selection.text.length.toLocaleString()}자 선택됨</span>
              <button type="button" className="btn btn-sm" data-testid="note-from-selection" onClick={() => document.getElementById("manuscript-note-body")?.focus()}>{FE15.comment}</button>
            </div>
          )}
          {!readOnly && assist && (
            <div className="assist-panel panel-v2">
              <div className="panel-title panel-title-v2"><h2>{ASSIST_ACTIONS.find((action) => action.key === assist.action)?.label || "편집 의견"}</h2><ProviderTag fallback={assist.provider === "local"} /></div>
              {assistStale && <p className="uncertain">이 제안은 이전 선택 영역 기준입니다</p>}
              <p className={assist.available ? "cand-statement" : "uncertain"}>{assist.diagnosis}</p>
              {assist.snapshot && (
                <p className="assist-source"><span className="eyebrow">요청 원문</span>{assist.snapshot.selectedText}</p>
              )}
              {assist.canonEvidence.map((evidence) => <div className="cite" key={evidence.id}><span className="coord">설정</span><span className="txt">{evidence.statement}</span></div>)}
              {assist.alternatives.map((alternative, index) => {
                const original = assist.snapshot?.selectedText || selection?.text || "";
                const delta = characterDelta(original, alternative);
                return (
                  <div className="alternative" key={`alt-${active?.id || "new"}-${index}`}>
                    <div>
                      <span className="eyebrow">대안 {index + 1} · {delta >= 0 ? `+${delta}` : delta}자</span>
                      <p className="inline-diff">
                        {inlineDiff(original, alternative).map((part, partIndex) => (
                          part.type === "eq" ? <span key={partIndex}>{part.text}</span>
                            : part.type === "del" ? <del key={partIndex}>{part.text}</del>
                              : <ins key={partIndex}>{part.text}</ins>
                        ))}
                      </p>
                    </div>
                    <div className="btn-row">
                      <button className="btn btn-approve" disabled={assistStale} onClick={() => void applyAlternative(alternative)}>적용</button>
                      <button className="btn btn-sm" onClick={() => void navigator.clipboard.writeText(alternative)}>복사</button>
                      <button className="btn btn-sm" disabled={!selection || !!assistBusy} onClick={() => void requestAssist(assist.action)}>다시 제안</button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {!readOnly && applyUndo && (
            <div className="assist-undo">
              <button
                type="button"
                className="btn btn-sm"
                data-testid="assist-undo"
                onClick={() => {
                  if (!editor) return;
                  editor.chain().focus().insertContentAt({ from: applyUndo.from, to: applyUndo.to }, applyUndo.original).run();
                  syncEditorSnapshot(editor);
                  void saveNow({ checkpoint: "manual" });
                  setApplyUndo(null);
                  flash("적용 전 문장으로 되돌렸습니다.");
                }}
              >
                되돌리기
              </button>
            </div>
          )}
          {active && (
            <ManuscriptNotes
              projectId={project.id}
              chapterId={active.id}
              selection={selection ? { start: selection.start, end: selection.end, text: selection.text } : null}
              canAccept={!readOnly}
              flash={flash}
              onNotesChange={(notes) => setNoteMarks(notes.map((note) => ({
                id: note.id,
                start: note.start,
                end: note.end,
                kind: note.kind,
              })))}
              onJumpToNote={(note) => {
                if (!editor) return;
                const found = locateExcerpt(editorPlainText(editor), note.selectedText, { start: note.start, end: note.end });
                if (found) focusPlainRange(editor, found.start, found.end);
              }}
              onPrepareAccept={async (note) => {
                if (!editor) return null;
                const found = locateExcerpt(editorPlainText(editor), note.selectedText, { start: note.start, end: note.end });
                if (!found) return null;
                focusPlainRange(editor, found.start, found.end);
                const range = selectionFromEditor(editor);
                if (!range) return null;
                editor.chain().focus().insertContentAt({ from: range.from, to: range.to }, note.body).run();
                syncEditorSnapshot(editor);
                return { contentRich: editor.getJSON() as ManuscriptRichContent, content: editorPlainText(editor) };
              }}
              onAccepted={() => {
                void client.getChapter(project.id, active.id).then((response) => loadChapter(response.chapter));
              }}
            />
          )}
          {!readOnly && <div className="writing-footer">
            <div className="revision-controls">
              <select value={revisionId} onChange={(event) => setRevisionId(event.target.value)} aria-label="복원할 원고 버전">
                <option value="">복원할 중요 버전</option>
                {revisions.map((revision) => <option key={revision.id} value={revision.id}>v{revision.version} · {revision.reason} · {new Date(revision.createdAt).toLocaleString("ko-KR")}</option>)}
              </select>
              <button className="btn btn-sm" onClick={() => void restoreRevision()} disabled={!revisionId}>복원</button>
            </div>
            <button className="btn btn-primary" onClick={() => void analyze()} disabled={!!busy || content.trim().length < 10}>{busy ? <span className="spinner" /> : lastAnalyzed ? FE15.reanalyzeChapter : FE15.analyzeChapter}</button>
          </div>}
        </>
      ) : (
        <div className="empty-writing">{readOnly ? <span className="empty-note">아직 작성된 회차가 없습니다.</span> : <button className="btn btn-primary" onClick={onAddChapter}>첫 회차 만들기</button>}</div>
      )}
      {conflict && (
        <ConflictDialog
          conflict={conflict}
          onKeepLocal={() => void resolveConflict("keep-local")}
          onUseServer={() => void resolveConflict("use-server")}
          onMerged={(content) => void resolveConflict("merged", content)}
          onCopy={() => void navigator.clipboard.writeText(conflict.localContent)}
        />
      )}
    </section>
  );
}
