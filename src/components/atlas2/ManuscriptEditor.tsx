"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import { client, ChapterVersionConflictError } from "./client";
import type {
  ManuscriptAssistAction,
  ManuscriptAssistResult,
  ManuscriptChapter,
  ManuscriptRevision,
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
  SEARCH_HIGHLIGHT_META,
  findPlainMatches,
  parseManuscriptLineHeight,
  type SearchHighlight,
} from "@/lib/atlas2/manuscript-editor-extensions";
import { initialTipTapDoc } from "@/lib/atlas2/manuscript-plain";
import { parseEpisodeHeading, splitTargetIndexes } from "@/lib/atlas2/episode-headings";
import { requestAsk } from "@/lib/atlas2/ask-request";
import { mergeLoadedChapter, mergeProjectMetadata } from "@/lib/atlas2/project-view";
import {
  baselineFromChapter,
  decideChapterSwitch,
  isManuscriptDirty,
  type EditorBaseline,
} from "@/lib/atlas2/manuscript-switch";
import { PENDING_INBOX_LABEL } from "@/lib/atlas2/studio-copy";
import { fallbackNotice } from "./studio-shared";
import { replaceAllPreservingMarks } from "@/lib/atlas2/manuscript-replace";
import { plainRangeToDocRange } from "@/lib/atlas2/plain-offset";
import { shouldSubmitOnEnter } from "@/lib/atlas2/ime";
import {
  atlasDeviceId,
  deleteLocalChapterSnapshot,
  getLocalChapterSnapshot,
  putLocalChapterSnapshot,
} from "@/lib/atlas2/local-recovery";
import { ConflictDialog, type ConflictSides } from "./ConflictDialog";
import { useConfirm } from "./Confirm";
import { FE15 } from "@/lib/atlas2/studio-copy";
import { locateExcerpt } from "@/lib/atlas2/excerpt-locate";
import type { ReviewIssue } from "@/lib/atlas2/types";
import type { AssistSession } from "./AssistResultPanel";
import { BatchImporter } from "./BatchImporter";
import { Icon } from "./Icon";
import { Menu, useAnchoredPopover, type MenuEntry } from "./Menu";
import { VersionHistoryDialog } from "./VersionHistoryDialog";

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

/** One primary AI action plus the rest in a menu, so the band never overflows. */
function AssistActionButtons({
  selection,
  assistBusy,
  readOnly,
  onAssist,
  onAsk,
  placement = "top",
}: {
  selection: EditorSelection | null;
  assistBusy: ManuscriptAssistAction | null;
  readOnly: boolean;
  onAssist: (action: ManuscriptAssistAction) => void;
  onAsk?: () => void;
  placement?: "top" | "bottom";
}) {
  if (readOnly) return null;
  const disabled = !selection || !!assistBusy;
  const [primary, secondary, ...restEdit] = ASSIST_EDIT;
  const items: MenuEntry[] = [
    { heading: "다듬기" },
    ...restEdit.map((action) => ({ label: action.label, onSelect: () => onAssist(action.key), disabled })),
    { separator: true },
    { heading: "점검" },
    ...ASSIST_CHECK.map((action) => ({ label: action.label, onSelect: () => onAssist(action.key), disabled })),
  ];
  return (
    <>
      <button type="button" className="btn btn-sm btn-primary" onClick={() => onAssist(primary.key)} disabled={disabled}>
        {assistBusy === primary.key ? <span className="spinner" /> : <Icon name="sparkle" />}
        {primary.label}
      </button>
      <button type="button" className="btn btn-sm" onClick={() => onAssist(secondary.key)} disabled={disabled}>
        {assistBusy === secondary.key ? <span className="spinner" /> : null}
        {secondary.label}
      </button>
      {onAsk && (
        <button type="button" className="btn btn-sm" onClick={onAsk} disabled={!selection} data-testid="ask-selection" title="고른 문단을 앞 회차 원고·설정과 대조해 물어봅니다">
          이 부분 물어보기
        </button>
      )}
      <Menu items={items} ariaLabel="AI 도움 더보기" triggerClassName="btn btn-sm" placement={placement} disabled={disabled}>
        {assistBusy && assistBusy !== primary.key && assistBusy !== secondary.key ? <span className="spinner" /> : null}
        더보기
        <Icon name="chevron-down" />
      </Menu>
    </>
  );
}

const BLOCK_SEPARATOR = "\n";
const DEFAULT_FONT_SIZE = "18px";

export type LiveDraft = { chapterId: string; title: string; content: string };

export type WritingChrome = {
  title: string;
  setTitle: (title: string) => void;
  saveLabel: string;
  saveState: "saved" | "saving" | "error" | "offline" | "conflict";
  readOnly: boolean;
  hasChapter: boolean;
};

type EditorSelection = {
  start: number;
  end: number;
  text: string;
  from: number;
  to: number;
};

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

function AlignIcon({ align }: { align: "left" | "center" | "right" }) {
  const widths = [12, 8, 12];
  const xFor = (width: number) => (align === "left" ? 2 : align === "right" ? 14 - width : (16 - width) / 2);
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      {widths.map((width, index) => (
        <rect key={index} x={xFor(width)} y={3.25 + index * 4} width={width} height="1.5" rx="0.75" fill="currentColor" />
      ))}
    </svg>
  );
}

function IndentIcon({ kind }: { kind: "in" | "out" | "first" }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      {kind === "first" ? (
        <>
          <path d="M7 3.5h7M2 8h12M2 12.5h12" />
          <path d="M2 2.5l2.5 1.5L2 5.5" />
        </>
      ) : (
        <>
          <path d="M8 3.5h6M8 8h6M8 12.5h6" />
          {kind === "in" ? <path d="M2 5.5L4.5 8 2 10.5" /> : <path d="M4.5 5.5L2 8l2.5 2.5" />}
        </>
      )}
    </svg>
  );
}

function LineHeightField({ editor, readOnly }: { editor: Editor; readOnly: boolean }) {
  const rawApplied = editor.getAttributes("paragraph").lineHeight;
  const applied = rawApplied ? String(rawApplied) : "1.8";
  const isPreset = (MANUSCRIPT_LINE_HEIGHT_OPTIONS as readonly string[]).includes(applied);
  const [customOpen, setCustomOpen] = useState(!isPreset && Boolean(rawApplied));
  const [draft, setDraft] = useState(applied);

  useEffect(() => {
    setDraft(applied);
    setCustomOpen(!isPreset && Boolean(rawApplied));
  }, [applied, isPreset, rawApplied]);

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
    <div className="text-style-row">
      <label className="label" htmlFor="manuscript-line-height">줄간격</label>
      <div className="text-style-inline">
        <select
          id="manuscript-line-height"
          className="field"
          value={customOpen ? LINE_HEIGHT_CUSTOM : isPreset ? applied : ""}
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
          {!isPreset && !customOpen && <option value="">기본</option>}
          {MANUSCRIPT_LINE_HEIGHT_OPTIONS.map((lineHeight) => (
            <option key={lineHeight} value={lineHeight}>{lineHeight}</option>
          ))}
          <option value={LINE_HEIGHT_CUSTOM}>직접 입력</option>
        </select>
        {customOpen && (
          <input
            className="field"
            type="number"
            min={1}
            max={3}
            step={0.05}
            value={draft}
            disabled={readOnly}
            aria-label="줄간격 직접 입력"
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => apply(draft)}
            onKeyDown={(event) => {
              if (event.key === "Enter") apply(draft);
            }}
          />
        )}
      </div>
    </div>
  );
}
const LINE_HEIGHT_CUSTOM = "__custom__";

/** Font, size and line height live together behind one toolbar button. */
function TextStyleControl({ editor, readOnly }: { editor: Editor; readOnly: boolean }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverStyle = useAnchoredPopover(open, triggerRef, { align: "start", onDismiss: () => setOpen(false) });
  const currentFont = editor.getAttributes("textStyle").fontFamily || MANUSCRIPT_FONT_OPTIONS[0].value;
  const currentSize = editor.getAttributes("textStyle").fontSize || DEFAULT_FONT_SIZE;
  const fontLabel = MANUSCRIPT_FONT_OPTIONS.find((option) => option.value === currentFont)?.label || "글꼴";

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  return (
    <div className="menu-anchor text-style" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="toolbar-select"
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={`글자 모양: ${fontLabel} ${currentSize.replace("px", "")}`}
        title="글꼴·크기·줄간격"
        disabled={readOnly}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="toolbar-select-font">{fontLabel}</span>
        <span className="toolbar-select-size num">{currentSize.replace("px", "")}</span>
        <Icon name="chevron-down" size={14} />
      </button>
      {open && (
        <div className="menu-popover text-style-popover" data-align="start" role="group" aria-label="표시 설정" style={popoverStyle}>
          <div className="text-style-row">
            <label className="label" htmlFor="manuscript-font">글꼴</label>
            <select
              id="manuscript-font"
              className="field"
              aria-label="글꼴"
              value={currentFont}
              onChange={(event) => editor.chain().focus().setFontFamily(event.target.value).run()}
            >
              {MANUSCRIPT_FONT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>
          <div className="text-style-row">
            <span className="label" id="manuscript-size-label">글자 크기</span>
            <div className="segmented-control" role="radiogroup" aria-labelledby="manuscript-size-label">
              {MANUSCRIPT_SIZE_OPTIONS.map((size) => (
                <button
                  key={size}
                  type="button"
                  role="radio"
                  aria-checked={currentSize === size}
                  onClick={() => editor.chain().focus().setFontSize(size).run()}
                >
                  {size.replace("px", "")}
                </button>
              ))}
            </div>
          </div>
          <LineHeightField editor={editor} readOnly={readOnly} />
          <p className="text-style-note">선택한 문장에 적용됩니다. 선택이 없으면 이어서 쓰는 글자에 적용됩니다.</p>
        </div>
      )}
    </div>
  );
}

function ManuscriptToolbar({
  editor,
  readOnly,
  findOpen,
  onToggleFind,
  onOpenHistory,
  onSplitHere,
}: {
  editor: Editor | null;
  readOnly: boolean;
  findOpen: boolean;
  onToggleFind: () => void;
  onOpenHistory: () => void;
  onSplitHere: () => void;
}) {
  if (!editor) return <div className="manuscript-toolbar-host" />;
  const mark = (name: "bold" | "italic" | "underline" | "strike", label: string, glyph: string, shortcut: string, run: () => void) => (
    <button
      type="button"
      className={`icon-command mark-${name}`}
      disabled={readOnly}
      aria-pressed={editor.isActive(name)}
      aria-label={label}
      title={`${label} (${shortcut})`}
      onClick={run}
    >
      {glyph}
    </button>
  );

  return (
    <div className="manuscript-toolbar-host">
      <div className="manuscript-toolbar" role="toolbar" aria-label="원고 도구" data-testid="primary-toolbar">
        <div className="manuscript-toolbar-cluster" role="group" aria-label="편집">
          <button type="button" className="icon-command" disabled={readOnly || !editor.can().undo()} title="실행 취소 (⌘Z)" aria-label="실행 취소" onClick={() => editor.chain().focus().undo().run()}>
            <Icon name="undo" />
          </button>
          <button type="button" className="icon-command" disabled={readOnly || !editor.can().redo()} title="다시 실행 (⇧⌘Z)" aria-label="다시 실행" onClick={() => editor.chain().focus().redo().run()}>
            <Icon name="redo" />
          </button>
        </div>
        <div className="manuscript-toolbar-cluster" role="group" aria-label="글자 모양">
          <TextStyleControl editor={editor} readOnly={readOnly} />
        </div>
        <div className="manuscript-toolbar-cluster" role="group" aria-label="서식">
          {mark("bold", "굵게", "B", "⌘B", () => editor.chain().focus().toggleBold().run())}
          {mark("italic", "기울임", "I", "⌘I", () => editor.chain().focus().toggleItalic().run())}
          {mark("underline", "밑줄", "U", "⌘U", () => editor.chain().focus().toggleUnderline().run())}
          {mark("strike", "취소선", "S", "⇧⌘X", () => editor.chain().focus().toggleStrike().run())}
          <span className="toolbar-sep" aria-hidden="true" />
          {(["left", "center", "right"] as const).map((align) => {
            const label = align === "left" ? "왼쪽 맞춤" : align === "center" ? "가운데 맞춤" : "오른쪽 맞춤";
            return (
              <button key={align} type="button" className="icon-command" disabled={readOnly} title={label} aria-label={label} aria-pressed={editor.isActive({ textAlign: align })} onClick={() => editor.chain().focus().setTextAlign(align).run()}>
                <AlignIcon align={align} />
              </button>
            );
          })}
          <span className="toolbar-sep" aria-hidden="true" />
          <button type="button" className="icon-command" disabled={readOnly} title="들여쓰기" aria-label="들여쓰기" onClick={() => {
            const indent = editor.getAttributes("paragraph").indent || "0px";
            const next = `${Math.min(160, Number.parseInt(indent, 10) + 24 || 24)}px`;
            editor.chain().focus().setParagraphIndent(next).run();
          }}>
            <IndentIcon kind="in" />
          </button>
          <button type="button" className="icon-command" disabled={readOnly} title="내어쓰기" aria-label="내어쓰기" onClick={() => {
            const indent = editor.getAttributes("paragraph").indent || "0px";
            const current = Number.parseInt(indent, 10) || 0;
            if (current <= 0) editor.chain().focus().unsetParagraphIndent().run();
            else editor.chain().focus().setParagraphIndent(`${Math.max(0, current - 24)}px`).run();
          }}>
            <IndentIcon kind="out" />
          </button>
          <button type="button" className="icon-command" disabled={readOnly} title="첫 줄 들여쓰기" aria-label="첫 줄 들여쓰기" onClick={() => editor.chain().focus().setFirstLineIndent("1.5em").run()}>
            <IndentIcon kind="first" />
          </button>
        </div>
        <span className="toolbar-spacer" aria-hidden="true" />
        <div className="manuscript-toolbar-cluster" role="group" aria-label="원고 관리">
          <button type="button" className="icon-command" aria-pressed={findOpen} aria-label="찾기 및 바꾸기" title="찾기 및 바꾸기 (⌘F)" onClick={onToggleFind}>
            <Icon name="search" />
          </button>
          {!readOnly && (
            <button
              type="button"
              className="btn btn-sm btn-ghost toolbar-split"
              data-testid="split-chapter-here"
              onClick={onSplitHere}
              title="커서가 있는 문단부터 끝까지를 새 회차로 나눕니다"
            >
              여기서 회차 나누기
            </button>
          )}
          <button type="button" className="btn btn-sm btn-ghost toolbar-history" onClick={onOpenHistory} title="버전 기록 (저장: ⌘S)">
            <Icon name="history" />
            <span>버전 기록</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function FindReplaceBar({
  editor,
  readOnly,
  onSearch,
  onClose,
}: {
  editor: Editor | null;
  readOnly: boolean;
  onSearch: (search: SearchHighlight) => void;
  onClose: (range: { from: number; to: number } | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [replace, setReplace] = useState("");
  const [active, setActive] = useState(-1);
  const plain = editorPlainText(editor);
  const matches = useMemo(() => findPlainMatches(plain, query), [plain, query]);
  const total = matches.length;

  const rangeAt = (index: number) => {
    if (!editor || index < 0 || index >= matches.length) return null;
    return plainRangeToDocRange(editor.state.doc, matches[index], matches[index] + query.length, BLOCK_SEPARATOR);
  };

  useEffect(() => {
    onSearch({ query, active });
  }, [active, onSearch, query]);

  useEffect(() => () => onSearch({ query: "", active: -1 }), [onSearch]);

  // Keep the active hit on screen without stealing focus from the input.
  useEffect(() => {
    if (!editor || active < 0) return;
    window.requestAnimationFrame(() => {
      editor.view.dom.querySelector(".search-hit.current")?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  }, [active, editor, query]);

  const go = (delta: 1 | -1) => {
    if (total === 0) return;
    setActive((current) => (current < 0 ? (delta === 1 ? 0 : total - 1) : (current + delta + total) % total));
  };

  const replaceOne = () => {
    if (!editor || readOnly || total === 0) return;
    const index = active < 0 ? 0 : Math.min(active, total - 1);
    const range = rangeAt(index);
    if (!range) return;
    editor.chain().insertContentAt(range, replace).run();
    setActive(Math.min(index, total - 2));
  };

  const replaceAll = () => {
    if (!editor || readOnly || !query || total === 0) return;
    replaceAllPreservingMarks(editor, query, replace);
    setActive(-1);
  };

  const close = () => onClose(rangeAt(active));

  return (
    <div
      className="manuscript-find-bar"
      role="search"
      aria-label="찾기 및 바꾸기"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      <div className="find-field">
        <Icon name="search" />
        <input
          autoFocus
          value={query}
          onChange={(event) => { setQuery(event.target.value); setActive(-1); }}
          onKeyDown={(event) => {
            if (!shouldSubmitOnEnter(event)) return;
            event.preventDefault();
            go(event.shiftKey ? -1 : 1);
          }}
          placeholder="찾을 문구"
          aria-label="찾기"
        />
        {query && <span className="find-count num" aria-live="polite">{total === 0 ? "없음" : `${active < 0 ? "-" : active + 1} / ${total}`}</span>}
      </div>
      <div className="btn-row find-nav">
        <button type="button" className="icon-command" onClick={() => go(-1)} disabled={total === 0} aria-label="이전 찾기" title="이전 (⇧Enter)">
          <Icon name="chevron-down" style={{ transform: "rotate(180deg)" }} />
        </button>
        <button type="button" className="icon-command" onClick={() => go(1)} disabled={total === 0} aria-label="다음 찾기" title="다음 (Enter)">
          <Icon name="chevron-down" />
        </button>
      </div>
      {!readOnly && (
        <>
          <div className="find-field">
            <input
              value={replace}
              onChange={(event) => setReplace(event.target.value)}
              onKeyDown={(event) => {
                if (!shouldSubmitOnEnter(event)) return;
                event.preventDefault();
                replaceOne();
              }}
              placeholder="바꿀 문구"
              aria-label="바꾸기"
            />
          </div>
          <button type="button" className="btn btn-sm" onClick={replaceOne} disabled={total === 0}>바꾸기</button>
          <button type="button" className="btn btn-sm" onClick={replaceAll} disabled={total === 0}>모두 바꾸기</button>
        </>
      )}
      <button type="button" className="icon-command find-close" onClick={close} aria-label="찾기 닫기" title="닫기 (Esc)">
        <Icon name="close" />
      </button>
    </div>
  );
}

function focusPlainRange(editor: Editor, start: number, end: number) {
  const range = plainRangeToDocRange(editor.state.doc, start, end, BLOCK_SEPARATOR);
  if (!range) return;
  editor.chain().focus().setTextSelection(range).scrollIntoView().run();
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
  onWritingChrome,
  showTip,
  onDismissTip,
  highlightExcerpt,
  highlightHint,
  issues = [],
  reviewId,
  onIssueJump,
  onAssistSession,
  onOpenAssistPanel,
  onOpenPanel,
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
  onWritingChrome: (chrome: WritingChrome | null) => void;
  showTip: boolean;
  onDismissTip: () => void;
  highlightExcerpt?: string | null;
  highlightHint?: { start?: number; end?: number; chapterId?: string } | null;
  issues?: ReviewIssue[];
  reviewId?: string;
  onIssueJump?: (issue: ReviewIssue) => void;
  onAssistSession?: (session: AssistSession | null) => void;
  onOpenAssistPanel?: () => void;
  onOpenPanel?: (panel: "overview" | "canon" | "ask") => void;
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
  // Body actually loaded into the editor. Null until a real chapter body (not a list stub) arrives.
  const [editorBaseline, setEditorBaseline] = useState<EditorBaseline | null>(() => baselineFromChapter(active));
  const [conflict, setConflict] = useState<ConflictSides | null>(null);
  const [selection, setSelection] = useState<EditorSelection | null>(null);
  const [assist, setAssist] = useState<ManuscriptAssistResult | null>(null);
  const [assistBusy, setAssistBusy] = useState<ManuscriptAssistAction | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [composing, setComposing] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [splitNoticeDismissed, setSplitNoticeDismissed] = useState<string | null>(null);
  const confirm = useConfirm();
  const [issueResolution, setIssueResolution] = useState<Record<string, ReviewIssue["resolution"]>>({});
  const [applyUndo, setApplyUndo] = useState<{
    from: number;
    to: number;
    original: string;
    replacement: string;
    suggestionId: string;
  } | null>(null);
  const [restoreUndo, setRestoreUndo] = useState<{
    chapterId: string;
    version: number;
    content: string;
    contentRich: ManuscriptRichContent | null;
  } | null>(null);
  const [selectionToolbar, setSelectionToolbar] = useState({ float: false, top: 0, left: 0, width: 0 });
  const writingSurfaceRef = useRef<HTMLElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef(title);
  const contentRef = useRef(content);
  const contentRichRef = useRef<ManuscriptRichContent | null>(contentRich);
  const versionRef = useRef(version);
  const activeIdRef = useRef(activeId);
  const editorBaselineRef = useRef<EditorBaseline | null>(editorBaseline);
  const dirtyRef = useRef(false);
  const saveQueueRef = useRef<Promise<ManuscriptChapter | null>>(Promise.resolve(null));
  const flushDedupeRef = useRef(createManuscriptFlushDedupe());
  const editorRef = useRef<Editor | null>(null);
  const assistAnchorRef = useRef<EditorSelection | null>(null);

  const searchRef = useRef<SearchHighlight>({ query: "", active: -1 });
  const extensions = useMemo(() => createManuscriptEditorExtensions({ getSearch: () => searchRef.current }), []);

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

  const updateSearch = useCallback((search: SearchHighlight) => {
    const previous = searchRef.current;
    if (previous.query === search.query && previous.active === search.active) return;
    searchRef.current = search;
    const current = editorRef.current;
    if (current && !current.isDestroyed) current.view.dispatch(current.state.tr.setMeta(SEARCH_HIGHLIGHT_META, true));
  }, []);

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
    const baseline = baselineFromChapter(chapter);
    editorBaselineRef.current = baseline;
    setEditorBaseline(baseline);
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
    setHistoryOpen(false);
    setRestoreUndo(null);
    setFindOpen(false);
    setSaveState("saved");
    editor?.commands.setContent(initialTipTapDoc(chapter.content || "", chapter.contentRich));
  }, [editor]);

  const patchSavedChapter = useCallback((chapterId: string, version: number, updatedAt: number) => {
    if (editorBaselineRef.current?.chapterId === chapterId) {
      const baseline = {
        chapterId,
        title: titleRef.current,
        content: contentRef.current,
        contentRich: contentRichRef.current,
      };
      editorBaselineRef.current = baseline;
      setEditorBaseline(baseline);
    }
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

  const dirty = isManuscriptDirty({ active, baseline: editorBaseline, title, content, contentRich });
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
    const decision = decideChapterSwitch({
      next,
      activeId: activeIdRef.current,
      baseline: editorBaselineRef.current,
      conflict: Boolean(conflict),
    });
    if (decision === "clear") {
      editorBaselineRef.current = null;
      setEditorBaseline(null);
      setActiveId("");
      setTitle("");
      setContent("");
      setContentRich(null);
      return;
    }
    // "wait": the episode list is a stub without its body. Keep the current
    // chapter until the body arrives, so an empty editor is never saved over it.
    if (decision !== "load" || !next) return;
    const apply = async () => {
      if (dirtyRef.current) await saveNow();
      loadChapter(next);
    };
    void apply();
  }, [chapterId, conflict, loadChapter, project.manuscripts, saveNow]);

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
      onOpenAssistPanel?.();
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

  const saveVersionNow = async () => {
    if (!active || readOnly) return false;
    if (dirtyRef.current) {
      const flushed = await saveNow();
      if (!flushed) return false;
    }
    const saved = await saveNow({ checkpoint: "manual" });
    if (saved) flash("지금 원고를 버전으로 저장했습니다.");
    return Boolean(saved);
  };

  const restoreRevision = async (revision: ManuscriptRevision) => {
    if (!editor || !active || readOnly) return false;
    if (dirtyRef.current && !(await saveNow())) return false;
    const before = { content: contentRef.current, contentRich: contentRichRef.current };
    if (!revision.contentRich) {
      flash("서식 없이 저장된 이전 버전이라 본문만 복원합니다.");
    }
    editor.commands.setContent(initialTipTapDoc(revision.content || "", revision.contentRich));
    syncEditorSnapshot(editor);
    const saved = await saveNow({
      checkpoint: "manual",
      content: revision.content || "",
      contentRich: editor.getJSON() as ManuscriptRichContent,
    });
    if (!saved) {
      editor.commands.setContent(initialTipTapDoc(before.content, before.contentRich));
      syncEditorSnapshot(editor);
      return false;
    }
    setRestoreUndo({ chapterId: active.id, version: revision.version, ...before });
    return true;
  };

  const undoRestore = async () => {
    if (!editor || !restoreUndo || restoreUndo.chapterId !== activeIdRef.current) return;
    const previous = restoreUndo;
    setRestoreUndo(null);
    editor.commands.setContent(initialTipTapDoc(previous.content, previous.contentRich));
    syncEditorSnapshot(editor);
    const saved = await saveNow({ checkpoint: "manual", content: previous.content, contentRich: editor.getJSON() as ManuscriptRichContent });
    if (saved) flash("복원 전 원고로 되돌렸습니다.");
  };

  useEffect(() => {
    if (!restoreUndo) return;
    const timer = window.setTimeout(() => setRestoreUndo(null), 12_000);
    return () => window.clearTimeout(timer);
  }, [restoreUndo]);

  const saveVersionRef = useRef(saveVersionNow);
  saveVersionRef.current = saveVersionNow;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "s") {
        event.preventDefault();
        void saveVersionRef.current();
        return;
      }
      if (key === "f" && writingSurfaceRef.current?.contains(document.activeElement)) {
        event.preventDefault();
        setFindOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Top-level blocks that look like episode headings ("2화", "제3화 만남", "[4화]").
  // A chapter holding two or more is probably several episodes in one file.
  const episodeHeadingBlocks = useMemo(() => {
    if (!editor || editor.isDestroyed) return { targets: [] as Array<{ index: number; label: string }> };
    const blocks: string[] = [];
    editor.state.doc.forEach((node) => { blocks.push(node.textContent); });
    return { targets: splitTargetIndexes(blocks) };
    // `content` changes on every edit and drives the recount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, content]);
  const nextSplitHeading = episodeHeadingBlocks.targets[0] || null;
  // Any heading that follows real body text starts another episode inside this chapter.
  const showSplitNotice = !readOnly && Boolean(active) && episodeHeadingBlocks.targets.length >= 1
    && Boolean(nextSplitHeading) && splitNoticeDismissed !== activeId;

  const splitAtBlock = async (blockIndex: number) => {
    if (!editor || !active || readOnly || busy) return;
    const blockCount = editor.state.doc.childCount;
    if (blockIndex < 1 || blockIndex >= blockCount) {
      flash("회차 첫 문단에서는 나눌 수 없습니다. 새 회차가 시작될 문단에 커서를 두세요.", true);
      return;
    }
    const firstLine = editor.state.doc.child(blockIndex).textContent.trim();
    const heading = parseEpisodeHeading(firstLine);
    const preview = firstLine.length > 30 ? `${firstLine.slice(0, 30)}…` : firstLine || "빈 문단";
    const ok = await confirm({
      title: "회차 나누기",
      body: `“${preview}” 문단부터 끝까지를 ${heading ? `새 회차 “${heading}”` : "바로 다음 새 회차"}로 옮깁니다. `
        + "나누기 전 원고는 버전 기록에 남습니다.",
      confirmLabel: "나누기",
    });
    if (!ok) return;
    if (dirtyRef.current && !(await saveNow())) return;
    setBusy("회차 나누는 중");
    try {
      const response = await client.splitChapter(project.id, active.id, { baseVersion: versionRef.current, blockIndex });
      const [kept, created] = await Promise.all([
        client.getChapter(project.id, active.id),
        client.getChapter(project.id, response.created.id),
      ]);
      await deleteLocalChapterSnapshot(project.id, active.id);
      dirtyRef.current = false;
      loadChapter(kept.chapter);
      setProject(mergeLoadedChapter(
        mergeLoadedChapter(mergeProjectMetadata(project, response.project), kept.chapter, false),
        created.chapter,
        false,
      ));
      flash(`“${response.created.title}” 회차로 나눴습니다.`);
      onChapterChange(response.created.id);
    } catch (error) {
      flash((error as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  /** Split at every episode heading after the opening one, in one save. */
  const splitAllAtHeadings = async () => {
    if (!editor || !active || readOnly || busy) return;
    const targets = episodeHeadingBlocks.targets;
    if (!targets.length) return;
    const labels = targets.map((target) => target.label);
    const shown = labels.length > 6 ? `${labels.slice(0, 6).join(", ")} 외 ${labels.length - 6}개` : labels.join(", ");
    const ok = await confirm({
      title: "회차 한꺼번에 나누기",
      body: `제목 줄 ${targets.length}개(${shown})를 기준으로 이 회차를 ${targets.length + 1}개 회차로 나눕니다. `
        + "각 제목 줄은 새 회차 제목이 됩니다. 나누기 전 원고는 버전 기록에 남습니다.",
      confirmLabel: `${targets.length + 1}개 회차로 나누기`,
    });
    if (!ok) return;
    if (dirtyRef.current && !(await saveNow())) return;
    setBusy("회차 나누는 중");
    try {
      const response = await client.splitChapter(project.id, active.id, {
        baseVersion: versionRef.current,
        blockIndexes: targets.map((target) => target.index),
      });
      const kept = await client.getChapter(project.id, active.id);
      await deleteLocalChapterSnapshot(project.id, active.id);
      dirtyRef.current = false;
      loadChapter(kept.chapter);
      setProject(mergeLoadedChapter(mergeProjectMetadata(project, response.project), kept.chapter, false));
      flash(`${response.createdAll.length + 1}개 회차로 나눴습니다 (${response.createdAll.map((item) => item.title).join(", ")}).`);
    } catch (error) {
      flash((error as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  const askAboutSelection = () => {
    if (!active || !selection || selection.text.trim().length < 2) return;
    requestAsk({
      selection: { chapterId: active.id, start: selection.start, end: selection.end, text: selection.text.slice(0, 2000) },
      kind: "scene",
    });
    onOpenPanel?.("ask");
  };

  const splitHere = () => {
    if (!editor) return;
    void splitAtBlock(editor.state.selection.$from.index(0));
  };

  const lastAnalyzed = Boolean(active?.lastAnalyzedRevisionId);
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

  const applyAssistRef = useRef(applyAlternative);
  applyAssistRef.current = applyAlternative;
  const requestAssistRef = useRef(requestAssist);
  requestAssistRef.current = requestAssist;

  useEffect(() => {
    onAssistSession?.({
      assist,
      stale: assistStale,
      busy: assistBusy,
      selectionText: selection?.text || "",
      onDismiss: () => {
        setAssist(null);
        assistAnchorRef.current = null;
      },
      onApply: (alternative) => void applyAssistRef.current(alternative),
      onRetry: () => {
        if (assist) void requestAssistRef.current(assist.action);
      },
    });
  }, [assist, assistBusy, assistStale, onAssistSession, selection?.text]);

  useEffect(() => () => onAssistSession?.(null), [onAssistSession]);

  const saveLabel = saveState === "saving"
    ? "저장 중"
    : saveState === "offline"
      ? "오프라인"
      : saveState === "error"
        ? "저장 실패"
        : saveState === "conflict"
          ? "충돌 해결 필요"
          : `저장됨${savedAt ? ` · ${new Date(savedAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}` : ""}`;

  useEffect(() => {
    onWritingChrome({
      title,
      setTitle,
      saveLabel,
      saveState,
      readOnly,
      hasChapter: Boolean(active),
    });
  }, [active, onWritingChrome, readOnly, saveLabel, saveState, title]);

  useEffect(() => () => onWritingChrome(null), [onWritingChrome]);

  useEffect(() => {
    if (showTip && content.trim()) onDismissTip();
  }, [content, onDismissTip, showTip]);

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

  useEffect(() => {
    if (!assist) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setAssist(null);
      assistAnchorRef.current = null;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [assist]);

  const openIssues = issues.filter((issue) => {
    const resolution = issueResolution[issue.id] || issue.resolution;
    return resolution !== "ignored" && resolution !== "resolved" && resolution !== "reported";
  });
  const targetCharacters = active?.targetCharacters;

  return (
    <section className="writing-surface" ref={writingSurfaceRef}>
      {active ? (
        <>
          <div className="writing-compose">
            <ManuscriptToolbar
              editor={editor}
              readOnly={readOnly}
              findOpen={findOpen}
              onToggleFind={() => setFindOpen((value) => !value)}
              onOpenHistory={() => setHistoryOpen(true)}
              onSplitHere={splitHere}
            />
            {findOpen && (
              <FindReplaceBar
                editor={editor}
                readOnly={readOnly}
                onSearch={updateSearch}
                onClose={(range) => {
                  setFindOpen(false);
                  if (!editor) return;
                  if (range) editor.chain().focus().setTextSelection(range).run();
                  else editor.commands.focus();
                }}
              />
            )}
            <div className="manuscript-editor-scroll">
              {showSplitNotice && nextSplitHeading && (
                <div className="inline-warning split-notice" role="status" data-testid="split-notice">
                  <span>
                    이 회차 안에서 다른 회차가 시작되는 제목 줄이 {episodeHeadingBlocks.targets.length}개 있습니다. Atlas는 파일 하나를 회차 하나로 저장하니,
                    여러 화가 들어 있다면 나눠 주세요.
                  </span>
                  <div className="btn-row">
                    {episodeHeadingBlocks.targets.length >= 2 && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        data-testid="split-all-headings"
                        disabled={Boolean(busy)}
                        onClick={() => void splitAllAtHeadings()}
                      >
                        {episodeHeadingBlocks.targets.length + 1}개 회차로 한꺼번에 나누기
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm"
                      data-testid="split-at-next-heading"
                      disabled={Boolean(busy)}
                      onClick={() => void splitAtBlock(nextSplitHeading.index)}
                    >
                      “{nextSplitHeading.label}”부터 새 회차로 나누기
                    </button>
                    <button type="button" className="text-command" onClick={() => setSplitNoticeDismissed(activeId)}>
                      그대로 두기
                    </button>
                  </div>
                </div>
              )}
              {openIssues.length > 0 && (
                <details className="issue-strip">
                  <summary>
                    <span className="sev warning"><span className="tick" />점검 의견 {openIssues.length}개</span>
                    <span className="issue-strip-hint">항목을 누르면 해당 문장으로 이동합니다</span>
                    <Icon name="chevron-down" />
                  </summary>
                  <ul className="issue-list" aria-label="점검 표시">
                    {openIssues.map((issue) => (
                      <li key={issue.id} className={`issue-item sev-${issue.severity}`}>
                        <button
                          type="button"
                          className="issue-jump"
                          onClick={() => {
                            onIssueJump?.(issue);
                            if (!editor || !issue.excerpt) return;
                            const found = locateExcerpt(editorPlainText(editor), issue.excerpt, { start: issue.start, end: issue.end });
                            if (found) focusPlainRange(editor, found.start, found.end);
                          }}
                        >
                          <span className={`sev ${issue.severity}`}><span className="tick" />{issue.severity === "critical" ? "꼭 확인" : issue.severity === "warning" ? "주의" : "참고"}</span>
                          <strong>{issue.title}</strong>
                        </button>
                        {issue.suggestion && <p className="issue-suggestion">제안: {issue.suggestion}</p>}
                        {!readOnly && (
                          <div className="issue-actions">
                            {issue.suggestion && (
                              <button type="button" className="btn btn-sm" onClick={() => void applyIssueSuggestion(issue)}>제안 적용</button>
                            )}
                            <button type="button" className="text-command" onClick={() => void persistIssue(issue, "resolved")}>해결됨</button>
                            <button type="button" className="text-command" onClick={() => void persistIssue(issue, "ignored")}>무시</button>
                            <button type="button" className="text-command muted-command" onClick={() => void persistIssue(issue, "reported")}>잘못된 지적 신고</button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <div className="manuscript-page">
                <EditorContent editor={editor} className="manuscript-editor tiptap-manuscript" id="manuscript-editor" aria-label="원고 편집기" />
                {showTip && !content.trim() && (
                  <p className="manuscript-placeholder">
                    여기에 원고를 쓰세요. 다 쓴 뒤 <b>{FE15.analyzeChapter}</b>를 누르면 {PENDING_INBOX_LABEL}이 쌓이고, 문장을 선택하면 문장 다듬기·대사 다듬기를 고를 수 있습니다.
                  </p>
                )}
              </div>
            </div>
            <div className="writing-assist-dock">
              {selectionToolbar.float && (
                <div
                  ref={toolbarRef}
                  className="selection-tools selection-tools-float"
                  style={{
                    top: selectionToolbar.top,
                    left: selectionToolbar.left,
                    width: selectionToolbar.width,
                  }}
                >
                  <span className="selection-count">{selection ? `${selection.text.length.toLocaleString("ko-KR")}자 선택` : ""}</span>
                  <div className="assist-groups" aria-label="선택 도구">
                    <AssistActionButtons
                      selection={selection}
                      assistBusy={assistBusy}
                      readOnly={readOnly}
                      onAssist={(action) => void requestAssist(action)}
                      onAsk={askAboutSelection}
                      placement="bottom"
                    />
                  </div>
                </div>
              )}
              {!readOnly && applyUndo && (
                <div className="toast assist-undo-toast" role="status">
                  <span>AI 제안을 적용했습니다.</span>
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
                  <button type="button" className="icon-command" aria-label="알림 닫기" onClick={() => setApplyUndo(null)}><Icon name="close" /></button>
                </div>
              )}
              {!readOnly && restoreUndo && (
                <div className="toast assist-undo-toast restore-undo-toast" role="status">
                  <span>v{restoreUndo.version} 버전으로 복원했습니다.</span>
                  <button type="button" className="btn btn-sm" data-testid="restore-undo" onClick={() => void undoRestore()}>되돌리기</button>
                  <button type="button" className="icon-command" aria-label="알림 닫기" onClick={() => setRestoreUndo(null)}><Icon name="close" /></button>
                </div>
              )}
            </div>
          </div>
          <div className="writing-status-band" data-testid="writing-status-band">
            {selection && !selectionToolbar.float && !readOnly ? (
              <div className="status-assist-actions" aria-label="선택 도구">
                <span className="selection-count num">{selection.text.length.toLocaleString("ko-KR")}자 선택</span>
                <AssistActionButtons
                  selection={selection}
                  assistBusy={assistBusy}
                  readOnly={readOnly}
                  onAssist={(action) => void requestAssist(action)}
                  onAsk={askAboutSelection}
                />
              </div>
            ) : (
              <span className="status-meta">
                <span className="num">
                  {content.length.toLocaleString("ko-KR")}자
                  {targetCharacters ? ` / 목표 ${targetCharacters.toLocaleString("ko-KR")}자` : ""}
                </span>
                {!readOnly && <span className="status-hint">문장을 선택하면 AI로 다듬을 수 있습니다</span>}
              </span>
            )}
            {!readOnly && (
              <button
                className={`btn btn-sm writing-analyze ${selection && !selectionToolbar.float ? "" : "btn-primary"}`}
                onClick={() => void analyze()}
                disabled={!!busy || content.trim().length < 10}
                title="이 회차에 나온 인물·설정·사건을 찾아 확인 목록에 올립니다"
              >
                {busy ? <span className="spinner" /> : <Icon name="sparkle" />}
                {lastAnalyzed ? FE15.reanalyzeChapter : FE15.analyzeChapter}
              </button>
            )}
          </div>
        </>
      ) : (
        <div className="empty-writing">
          <div className="empty-writing-card">
            <span className="empty-writing-icon" aria-hidden="true"><Icon name="file" size={22} /></span>
            {readOnly ? (
              <>
                <h2>아직 작성된 회차가 없습니다</h2>
                <p>작가가 회차를 만들면 여기에서 읽을 수 있습니다.</p>
              </>
            ) : (
              <>
                <h2>첫 회차를 시작하세요</h2>
                <p>빈 회차에 바로 쓰거나 이미 쓴 원고 파일을 가져오세요. 원고를 쓴 뒤 <b>{FE15.analyzeChapter}</b>를 누르면 인물·설정 후보가 모입니다.</p>
                <div className="btn-row empty-writing-actions">
                  <button className="btn btn-primary btn-lg" onClick={onAddChapter}>빈 회차로 시작</button>
                  {onOpenPanel && project.logline && <button className="btn btn-lg" onClick={() => onOpenPanel("overview")}>기획 초안 보기</button>}
                </div>
                <BatchImporter project={project} setProject={setProject} destination="manuscript" readOnly={readOnly} flash={flash} onCandidatesFound={onOpenInbox} />
              </>
            )}
          </div>
        </div>
      )}
      {historyOpen && active && (
        <VersionHistoryDialog
          projectId={project.id}
          chapterId={active.id}
          chapterTitle={title || active.title}
          currentContent={content}
          readOnly={readOnly}
          onClose={() => setHistoryOpen(false)}
          onSaveNow={saveVersionNow}
          onRestore={restoreRevision}
        />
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
