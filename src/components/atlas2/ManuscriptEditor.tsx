"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import { client } from "./client";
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
} from "@/lib/atlas2/manuscript-editor-extensions";
import { initialTipTapDoc } from "@/lib/atlas2/manuscript-plain";
import { chapterDeleteConfirmMessage, nextChapterIdAfterDelete, PENDING_INBOX_LABEL } from "@/lib/atlas2/studio-copy";
import { fallbackNotice, ProviderTag } from "./studio-shared";

const ASSIST_ACTIONS: { key: ManuscriptAssistAction; label: string }[] = [
  { key: "polish", label: "문장 다듬기" },
  { key: "clarify", label: "더 명확하게" },
  { key: "preserve-tone", label: "현재 문체 유지" },
  { key: "diagnose", label: "중복·어색함 진단" },
  { key: "canon-check", label: "설정 충돌 확인" },
];

const BLOCK_SEPARATOR = "\n";
const PANE_WIDTH_KEY = "atlas-manuscript-pane-width";
const PANE_HEIGHT_KEY = "atlas-manuscript-pane-height";
const DEFAULT_PANE_WIDTH = 760;
const DEFAULT_PANE_HEIGHT = 560;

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
  const applied = String(editor.getAttributes("paragraph").lineHeight || "1.9");
  const [draft, setDraft] = useState(applied);
  const isPreset = (MANUSCRIPT_LINE_HEIGHT_OPTIONS as readonly string[]).includes(applied);

  useEffect(() => {
    setDraft(applied);
  }, [applied]);

  const apply = (raw: string) => {
    const parsed = parseManuscriptLineHeight(raw);
    if (!parsed) {
      setDraft(applied);
      return;
    }
    editor.chain().focus().setLineHeight(parsed).run();
    setDraft(parsed);
  };

  return (
    <div className="manuscript-toolbar-field manuscript-toolbar-line-height">
      <label>
        <span className="sr-only">줄간격</span>
        <select
          value={isPreset ? applied : ""}
          disabled={readOnly}
          onChange={(event) => apply(event.target.value)}
        >
          {!isPreset && <option value="">{applied}</option>}
          {MANUSCRIPT_LINE_HEIGHT_OPTIONS.map((lineHeight) => (
            <option key={lineHeight} value={lineHeight}>{lineHeight}</option>
          ))}
        </select>
      </label>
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
    </div>
  );
}

function ManuscriptToolbar({
  editor,
  readOnly,
  charCount,
  findOpen,
  onToggleFind,
}: {
  editor: Editor | null;
  readOnly: boolean;
  charCount: number;
  findOpen: boolean;
  onToggleFind: () => void;
}) {
  if (!editor) return null;
  const currentFont = editor.getAttributes("textStyle").fontFamily || MANUSCRIPT_FONT_OPTIONS[0].value;
  const currentSize = editor.getAttributes("textStyle").fontSize || "20px";

  return (
    <div className="manuscript-toolbar" role="toolbar" aria-label="원고 서식">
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
        <button type="button" className="icon-command icon-command-labeled" disabled={readOnly} title="첫 줄 들여쓰기" aria-label="첫 줄 들여쓰기" onClick={() => editor.chain().focus().setFirstLineIndent("1.5em").run()}>
          <FirstLineIcon />
          <span className="icon-command-caption">첫줄</span>
        </button>
      </div>
      <div className="manuscript-toolbar-group" aria-label="편집">
        <button type="button" className="icon-command icon-command-labeled" disabled={readOnly || !editor.can().undo()} title="실행 취소" aria-label="실행 취소" onClick={() => editor.chain().focus().undo().run()}>
          <UndoIcon direction="undo" />
          <span className="icon-command-caption">취소</span>
        </button>
        <button type="button" className="icon-command icon-command-labeled" disabled={readOnly || !editor.can().redo()} title="다시 실행" aria-label="다시 실행" onClick={() => editor.chain().focus().redo().run()}>
          <UndoIcon direction="redo" />
          <span className="icon-command-caption">다시</span>
        </button>
        <button type="button" className="icon-command" disabled={readOnly} aria-pressed={findOpen} onClick={onToggleFind}>찾기</button>
      </div>
      <span className="manuscript-char-count">{charCount.toLocaleString()}자</span>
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
    const plain = editorPlainText(editor);
    if (!plain.includes(query)) return;
    editor.commands.setContent(plain.split(query).join(replace));
  };

  return (
    <div className="manuscript-find-bar">
      <input className="field" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="찾을 문구" aria-label="찾기" />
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
  onChapterChange,
  onAddChapter,
  busy,
  setBusy,
  flash,
  readOnly,
  onOpenInbox,
  onDraftChange,
  showTip,
  onDismissTip,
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
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [selection, setSelection] = useState<EditorSelection | null>(null);
  const [assist, setAssist] = useState<ManuscriptAssistResult | null>(null);
  const [assistBusy, setAssistBusy] = useState<ManuscriptAssistAction | null>(null);
  const [revisionId, setRevisionId] = useState("");
  const [composing, setComposing] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [paneWidth, setPaneWidth] = useState(DEFAULT_PANE_WIDTH);
  const [paneHeight, setPaneHeight] = useState(DEFAULT_PANE_HEIGHT);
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

  const extensions = useMemo(() => createManuscriptEditorExtensions(), []);

  useEffect(() => {
    setPaneWidth(readPaneSize(PANE_WIDTH_KEY, DEFAULT_PANE_WIDTH));
    setPaneHeight(readPaneSize(PANE_HEIGHT_KEY, DEFAULT_PANE_HEIGHT));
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
    setContent(chapter.content);
    contentRef.current = chapter.content;
    setContentRich(chapter.contentRich ?? null);
    contentRichRef.current = chapter.contentRich ?? null;
    setVersion(chapter.version);
    versionRef.current = chapter.version;
    setSelection(null);
    setAssist(null);
    setRevisionId("");
    setFindOpen(false);
    setSaveState("saved");
    editor?.commands.setContent(initialTipTapDoc(chapter.content, chapter.contentRich));
  }, [editor]);

  const saveNow = useCallback(async (options?: {
    checkpoint?: "ai-apply" | "manual";
    content?: string;
    contentRich?: ManuscriptRichContent | null;
    title?: string;
  }) => {
    const task = saveQueueRef.current.then(async () => {
      const currentChapterId = activeIdRef.current;
      if (!currentChapterId) return null;
      setSaveState("saving");
      try {
        const response = await client.updateChapter(project.id, currentChapterId, {
          baseVersion: versionRef.current,
          title: options?.title ?? titleRef.current,
          content: options?.content ?? contentRef.current,
          contentRich: options?.contentRich ?? contentRichRef.current,
          checkpoint: options?.checkpoint,
        });
        versionRef.current = response.chapter.version;
        setVersion(response.chapter.version);
        setProject(response.project);
        setSaveState("saved");
        return response.chapter;
      } catch (error) {
        setSaveState("error");
        const message = (error as Error).message;
        if (message.includes("다른 창") || message.includes("최신 내용")) {
          try {
            const latest = await client.getProject(project.id);
            const chapter = latest.project.manuscripts.find((item) => item.id === currentChapterId);
            setProject(latest.project);
            if (chapter) loadChapter(chapter);
            flash("다른 창의 수정이 먼저 저장되어 최신 원고를 다시 불러왔어요.", true);
            return null;
          } catch {
            // Preserve the original conflict message when refresh also fails.
          }
        }
        flash(message, true);
        return null;
      }
    });
    saveQueueRef.current = task;
    return task;
  }, [flash, loadChapter, project.id, setProject]);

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
    if (!shouldRunDebouncedAutosave(dirty, composing)) return;
    setSaveState("saving");
    const timer = window.setTimeout(() => void saveNow(), 1200);
    return () => window.clearTimeout(timer);
  }, [composing, content, contentRich, dirty, saveNow, title]);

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
    const apply = async () => {
      if (dirtyRef.current) await saveNow();
      loadChapter(next);
    };
    void apply();
  }, [chapterId, loadChapter, project.manuscripts, saveNow]);

  const startResize = (axis: "width" | "height", event: React.PointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const startWidth = paneWidth;
    const startHeight = paneHeight;
    const onMove = (moveEvent: PointerEvent) => {
      if (axis === "width") {
        const next = Math.max(420, Math.min(window.innerWidth - 48, startWidth + (moveEvent.clientX - startX) * 2));
        setPaneWidth(next);
        window.localStorage.setItem(PANE_WIDTH_KEY, String(Math.round(next)));
      } else {
        const next = Math.max(280, Math.min(window.innerHeight - 220, startHeight + (moveEvent.clientY - startY)));
        setPaneHeight(next);
        window.localStorage.setItem(PANE_HEIGHT_KEY, String(Math.round(next)));
      }
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const moveChapter = async (delta: number) => {
    if (!active) return;
    if (dirty && !(await saveNow())) return;
    try {
      const response = await client.updateChapter(project.id, active.id, {
        baseVersion: versionRef.current,
        order: active.order + delta,
      });
      setProject(response.project);
      loadChapter(response.chapter);
    } catch (error) {
      flash((error as Error).message, true);
    }
  };

  const removeChapter = async () => {
    if (!active || !window.confirm(chapterDeleteConfirmMessage(active.title))) return;
    const nextId = nextChapterIdAfterDelete(project.manuscripts.map((chapter) => chapter.id), active.id);
    try {
      const response = await client.deleteChapter(project.id, active.id);
      setProject(response.project);
      const next = nextId ? response.project.manuscripts.find((chapter) => chapter.id === nextId) : undefined;
      if (next) {
        loadChapter(next);
        onChapterChange(next.id);
      } else {
        setActiveId("");
        setTitle("");
        setContent("");
        setContentRich(null);
        onChapterChange(null);
      }
    } catch (error) {
      flash((error as Error).message, true);
    }
  };

  const analyze = async () => {
    if (!active || content.trim().length < 10 || !editor) return;
    const saved = dirty ? await saveNow() : active;
    if (!saved) return;
    const selectionSnapshot = selectionFromEditor(editor);
    setBusy("현재 원고 분석 중");
    try {
      const response = await client.analyzeChapter(project.id, active.id);
      setProject(response.project);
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
    if (!active || !selection) return;
    const saved = dirty ? await saveNow() : active;
    if (!saved) return;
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
    } finally {
      setAssistBusy(null);
    }
  };

  const applyAlternative = async (alternative: string) => {
    if (!editor || !selection) return;
    const current = selectionFromEditor(editor);
    if (!current || current.text !== selection.text) {
      flash("선택한 원문이 달라졌습니다. 문장을 다시 선택해 주세요.", true);
      return;
    }
    editor.chain().focus().insertContentAt({ from: current.from, to: current.to }, alternative).run();
    syncEditorSnapshot(editor);
    const saved = await saveNow({
      checkpoint: "ai-apply",
      content: contentRef.current,
      contentRich: contentRichRef.current,
    });
    if (saved) {
      setSelection(null);
      setAssist(null);
      flash("선택한 대안을 반영하고 복원 지점을 남겼어요.");
    }
  };

  const revisions = project.manuscriptRevisions
    .filter((revision) => revision.chapterId === activeId)
    .sort((a, b) => b.createdAt - a.createdAt);
  const restoreRevision = async () => {
    const revision = revisions.find((item) => item.id === revisionId);
    if (!revision || !editor) return;
    editor.commands.setContent(initialTipTapDoc(revision.content));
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

  return (
    <section className="writing-surface" ref={writingSurfaceRef}>
      {showTip && (
        <div className="studio-empty-tip" role="status">
          <p>원고를 쓴 뒤 <b>현재 버전 분석</b>을 누르면 {PENDING_INBOX_LABEL}이 위에 쌓입니다. <b>맞아요</b> / <b>아니에요</b>로 확인하세요.</p>
          <button className="btn btn-sm" onClick={onDismissTip}>닫기</button>
        </div>
      )}
      {active ? (
        <>
          <div className="writing-head">
            <input className="chapter-title-input" value={title} onChange={(event) => setTitle(event.target.value)} aria-label="회차 제목" readOnly={readOnly} />
            <div className="writing-meta">
              <span className={`save-state save-indicator-v2 ${saveState}`}>{saveState === "saving" ? "저장 중" : saveState === "error" ? "저장 실패" : "저장됨"}</span>
              <span>{content.length.toLocaleString()}자</span>
              {!readOnly && <button className="icon-command" title="회차를 위로 이동" onClick={() => void moveChapter(-1)} disabled={active.order === 0}>↑</button>}
              {!readOnly && <button className="icon-command" title="회차를 아래로 이동" onClick={() => void moveChapter(1)} disabled={active.order === project.manuscripts.length - 1}>↓</button>}
              {!readOnly && <button className="icon-command danger" title="회차 삭제" onClick={() => void removeChapter()}>×</button>}
            </div>
          </div>
          <div className="manuscript-pane-host">
            <div
              ref={paneRef}
              className="manuscript-pane"
              style={{ width: `min(100%, ${paneWidth}px)`, height: `${paneHeight}px` }}
            >
              <ManuscriptToolbar
                editor={editor}
                readOnly={readOnly}
                charCount={content.length}
                findOpen={findOpen}
                onToggleFind={() => setFindOpen((value) => !value)}
              />
              {findOpen && <FindReplaceBar editor={editor} readOnly={readOnly} onClose={() => setFindOpen(false)} />}
              <div className="manuscript-editor-scroll">
                <EditorContent editor={editor} className="manuscript-editor manuscript-editor-v2 tiptap-manuscript" id="manuscript-editor" aria-label="원고 편집기" />
              </div>
              {!readOnly && (
                <>
                  <button type="button" className="manuscript-resize-handle manuscript-resize-e" aria-label="작성면 너비 조절" onPointerDown={(event) => startResize("width", event)} />
                  <button type="button" className="manuscript-resize-handle manuscript-resize-s" aria-label="작성면 높이 조절" onPointerDown={(event) => startResize("height", event)} />
                </>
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
            <span>{selection ? `${selection.text.length.toLocaleString()}자 선택됨` : "도움을 받을 문장을 선택하세요"}</span>
            <div className="btn-row">
              {ASSIST_ACTIONS.map((action) => (
                <button key={action.key} className="btn btn-sm" onClick={() => void requestAssist(action.key)} disabled={!selection || !!assistBusy}>
                  {assistBusy === action.key ? <span className="spinner" /> : action.label}
                </button>
              ))}
            </div>
          </div>}
          {!readOnly && assist && (
            <div className="assist-panel panel-v2">
              <div className="panel-title panel-title-v2"><h2>편집 의견</h2><ProviderTag fallback={assist.provider === "local"} /></div>
              <p className={assist.available ? "cand-statement" : "uncertain"}>{assist.diagnosis}</p>
              {assist.canonEvidence.map((evidence) => <div className="cite" key={evidence.id}><span className="coord">설정</span><span className="txt">{evidence.statement}</span></div>)}
              {assist.alternatives.map((alternative, index) => (
                <div className="alternative" key={`alt-${active?.id || "new"}-${index}`}>
                  <div><span className="eyebrow">대안 {index + 1}</span><p>{alternative}</p></div>
                  <button className="btn btn-approve" aria-label={`대안 ${index + 1} 적용`} onClick={() => void applyAlternative(alternative)}>이 문장으로 바꾸기</button>
                </div>
              ))}
            </div>
          )}
          {!readOnly && <div className="writing-footer">
            <div className="revision-controls">
              <select value={revisionId} onChange={(event) => setRevisionId(event.target.value)} aria-label="복원할 원고 버전">
                <option value="">복원할 중요 버전</option>
                {revisions.map((revision) => <option key={revision.id} value={revision.id}>v{revision.version} · {revision.reason} · {new Date(revision.createdAt).toLocaleString("ko-KR")}</option>)}
              </select>
              <button className="btn btn-sm" onClick={() => void restoreRevision()} disabled={!revisionId}>복원</button>
            </div>
            <button className="btn btn-primary" onClick={() => void analyze()} disabled={!!busy || content.trim().length < 10}>{busy ? <span className="spinner" /> : lastAnalyzed ? "현재 버전 다시 분석" : "현재 버전 분석"}</button>
          </div>}
        </>
      ) : (
        <div className="empty-writing">{readOnly ? <span className="empty-note">아직 작성된 회차가 없습니다.</span> : <button className="btn btn-primary" onClick={onAddChapter}>첫 회차 만들기</button>}</div>
      )}
    </section>
  );
}
