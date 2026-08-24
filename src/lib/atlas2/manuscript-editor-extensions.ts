import { Extension } from "@tiptap/core";
import FontFamily from "@tiptap/extension-font-family";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";
import TextStyle from "@tiptap/extension-text-style";
import Underline from "@tiptap/extension-underline";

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

export function createManuscriptEditorExtensions() {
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
  ];
}
