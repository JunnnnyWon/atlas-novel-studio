import { Extension } from "@tiptap/core";
import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import FontFamily from "@tiptap/extension-font-family";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";
import TextStyle from "@tiptap/extension-text-style";
import Underline from "@tiptap/extension-underline";
import { plainRangeToDocRange } from "./plain-offset";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    fontSize: {
      setFontSize: (size: string) => ReturnType;
      unsetFontSize: () => ReturnType;
    };
    lineHeight: {
      setLineHeight: (lineHeight: string) => ReturnType;
      unsetLineHeight: () => ReturnType;
    };
    paragraphIndent: {
      setParagraphIndent: (indent: string) => ReturnType;
      unsetParagraphIndent: () => ReturnType;
    };
    firstLineIndent: {
      setFirstLineIndent: (indent: string) => ReturnType;
      unsetFirstLineIndent: () => ReturnType;
    };
  }
}

const FontSize = Extension.create({
  name: "fontSize",
  addOptions() {
    return { types: ["textStyle"] };
  },
  addGlobalAttributes() {
    return [{
      types: this.options.types,
      attributes: {
        fontSize: {
          default: null,
          parseHTML: (element) => element.style.fontSize || null,
          renderHTML: (attributes) => {
            if (!attributes.fontSize) return {};
            return { style: `font-size: ${attributes.fontSize}` };
          },
        },
      },
    }];
  },
  addCommands() {
    return {
      setFontSize: (fontSize: string) => ({ chain }) => chain().setMark("textStyle", { fontSize }).run(),
      unsetFontSize: () => ({ chain }) => chain().setMark("textStyle", { fontSize: null }).removeEmptyTextStyle().run(),
    };
  },
});

const LineHeight = Extension.create({
  name: "lineHeight",
  addGlobalAttributes() {
    return [{
      types: ["paragraph"],
      attributes: {
        lineHeight: {
          default: null,
          parseHTML: (element) => element.style.lineHeight || null,
          renderHTML: (attributes) => {
            if (!attributes.lineHeight) return {};
            return { style: `line-height: ${attributes.lineHeight}` };
          },
        },
      },
    }];
  },
  addCommands() {
    return {
      setLineHeight: (lineHeight: string) => ({ commands }) => commands.updateAttributes("paragraph", { lineHeight }),
      unsetLineHeight: () => ({ commands }) => commands.updateAttributes("paragraph", { lineHeight: null }),
    };
  },
});

const ParagraphIndent = Extension.create({
  name: "paragraphIndent",
  addGlobalAttributes() {
    return [{
      types: ["paragraph"],
      attributes: {
        indent: {
          default: null,
          parseHTML: (element) => element.style.marginLeft || null,
          renderHTML: (attributes) => {
            if (!attributes.indent) return {};
            return { style: `margin-left: ${attributes.indent}` };
          },
        },
        firstLineIndent: {
          default: null,
          parseHTML: (element) => element.style.textIndent || null,
          renderHTML: (attributes) => {
            if (!attributes.firstLineIndent) return {};
            return { style: `text-indent: ${attributes.firstLineIndent}` };
          },
        },
      },
    }];
  },
  addCommands() {
    return {
      setParagraphIndent: (indent: string) => ({ commands }) => commands.updateAttributes("paragraph", { indent }),
      unsetParagraphIndent: () => ({ commands }) => commands.updateAttributes("paragraph", { indent: null }),
      setFirstLineIndent: (indent: string) => ({ commands }) => commands.updateAttributes("paragraph", { firstLineIndent: indent }),
      unsetFirstLineIndent: () => ({ commands }) => commands.updateAttributes("paragraph", { firstLineIndent: null }),
    };
  },
});

export const MANUSCRIPT_FONT_OPTIONS = [
  { label: "명조", value: "var(--serif)" },
  { label: "고딕", value: "var(--sans)" },
  { label: "바탕", value: '"Nanum Myeongjo", "Noto Serif KR", serif' },
  { label: "돋움", value: '"Pretendard", "Apple SD Gothic Neo", sans-serif' },
] as const;

export const MANUSCRIPT_SIZE_OPTIONS = ["14px", "16px", "18px", "20px", "22px", "24px"] as const;
export const MANUSCRIPT_LINE_HEIGHT_OPTIONS = ["1", "1.5", "2", "2.5"] as const;
export const MANUSCRIPT_LINE_HEIGHT_MIN = 1;
export const MANUSCRIPT_LINE_HEIGHT_MAX = 3;

export function parseManuscriptLineHeight(value: string): string | null {
  const trimmed = value.trim().replace(",", ".");
  if (!trimmed) return null;
  const numeric = Number.parseFloat(trimmed);
  if (!Number.isFinite(numeric)) return null;
  if (numeric < MANUSCRIPT_LINE_HEIGHT_MIN || numeric > MANUSCRIPT_LINE_HEIGHT_MAX) return null;
  return String(Number((Math.round(numeric * 100) / 100).toFixed(2)));
}

export type NoteMarkRange = {
  id: string;
  start: number;
  end: number;
  kind: "comment" | "suggestion";
};

const NOTE_MARKS_KEY = new PluginKey("noteMarks");

/** Smallest ProseMirror position whose plain text length (block sep = \\n) is `offset`. */
export function plainOffsetToPmPos(doc: PmNode, offset: number, blockSeparator = "\n"): number {
  const target = Math.max(0, offset);
  let lo = 0;
  let hi = doc.content.size;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const length = doc.textBetween(0, mid, blockSeparator).length;
    if (length < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function noteMarksExtension(getNotes: () => NoteMarkRange[]) {
  return Extension.create({
    name: "noteMarks",
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: NOTE_MARKS_KEY,
          props: {
            decorations(state) {
              const decorations: Decoration[] = [];
              for (const note of getNotes()) {
                if (note.end <= note.start) continue;
                const from = plainOffsetToPmPos(state.doc, note.start);
                const to = plainOffsetToPmPos(state.doc, note.end);
                if (to <= from) continue;
                decorations.push(Decoration.inline(from, to, {
                  class: note.kind === "suggestion" ? "note-mark note-mark-suggestion" : "note-mark",
                  "data-note-id": note.id,
                }));
              }
              return DecorationSet.create(state.doc, decorations);
            },
          },
        }),
      ];
    },
  });
}

export type SearchHighlight = { query: string; active: number };
export const SEARCH_HIGHLIGHT_META = "atlasSearchHighlight";
const SEARCH_HIGHLIGHT_KEY = new PluginKey("searchHighlight");
const SEARCH_HIGHLIGHT_LIMIT = 500;

/** Plain-text offsets of every match, capped so huge chapters stay responsive. */
export function findPlainMatches(plain: string, query: string, limit = SEARCH_HIGHLIGHT_LIMIT): number[] {
  if (!query) return [];
  const hits: number[] = [];
  let index = plain.indexOf(query);
  while (index >= 0 && hits.length < limit) {
    hits.push(index);
    index = plain.indexOf(query, index + query.length);
  }
  return hits;
}

/** Highlights find-bar matches without moving focus out of the find input. */
function searchHighlightExtension(getSearch: () => SearchHighlight) {
  return Extension.create({
    name: "searchHighlight",
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: SEARCH_HIGHLIGHT_KEY,
          props: {
            decorations(state) {
              const { query, active } = getSearch();
              if (!query) return null;
              const plain = state.doc.textBetween(0, state.doc.content.size, "\n");
              const decorations = findPlainMatches(plain, query).flatMap((start, index) => {
                const range = plainRangeToDocRange(state.doc, start, start + query.length);
                if (!range || range.to <= range.from) return [];
                return [Decoration.inline(range.from, range.to, { class: index === active ? "search-hit current" : "search-hit" })];
              });
              return DecorationSet.create(state.doc, decorations);
            },
          },
        }),
      ];
    },
  });
}

export function createManuscriptEditorExtensions(options?: { getNoteMarks?: () => NoteMarkRange[]; getSearch?: () => SearchHighlight }) {
  return [
    StarterKit.configure({
      blockquote: false,
      code: false,
      codeBlock: false,
      heading: false,
      horizontalRule: false,
    }),
    Underline,
    TextStyle,
    FontFamily,
    FontSize,
    LineHeight,
    ParagraphIndent,
    TextAlign.configure({ types: ["paragraph"] }),
    ...(options?.getNoteMarks ? [noteMarksExtension(options.getNoteMarks)] : []),
    ...(options?.getSearch ? [searchHighlightExtension(options.getSearch)] : []),
  ];
}
