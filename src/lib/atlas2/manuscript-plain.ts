import type { JSONContent } from "@tiptap/core";

export type ManuscriptRichContent = JSONContent;

type TipTapNode = {
  type?: string;
  text?: string;
  content?: TipTapNode[];
};

function nodePlainText(node: TipTapNode | null | undefined): string {
  if (!node) return "";
  if (node.type === "text" && typeof node.text === "string") return node.text;
  if (!Array.isArray(node.content)) return "";
  return node.content.map((child) => nodePlainText(child)).join("");
}

/** Derive submission/analyze plain text from TipTap JSON. Never emits HTML. */
export function plainTextFromTipTapJson(doc: unknown): string {
  if (!doc || typeof doc !== "object") return "";
  const root = doc as TipTapNode;
  if (root.type !== "doc" || !Array.isArray(root.content)) return "";
  const blocks = root.content.map((block) => nodePlainText(block));
  return blocks.join("\n");
}

export function plainTextToTipTapDoc(content: string): ManuscriptRichContent {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  return {
    type: "doc",
    content: lines.length
      ? lines.map((line) => ({
          type: "paragraph",
          content: line ? [{ type: "text", text: line }] : [],
        }))
      : [{ type: "paragraph" }],
  };
}

export function initialTipTapDoc(content: string, contentRich?: ManuscriptRichContent | null): ManuscriptRichContent {
  if (contentRich && typeof contentRich === "object" && contentRich.type === "doc") return contentRich;
  return plainTextToTipTapDoc(content);
}
