import type { Editor } from "@tiptap/core";

export function replaceAllPreservingMarks(editor: Editor, query: string, replacement: string): number {
  if (!query) return 0;
  const { state } = editor;
  const matches: Array<{ from: number; to: number }> = [];
  state.doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    let index = 0;
    while (index < node.text.length) {
      const found = node.text.indexOf(query, index);
      if (found < 0) break;
      matches.push({ from: pos + found, to: pos + found + query.length });
      index = found + Math.max(1, query.length);
    }
  });
  if (matches.length === 0) return 0;
  let { tr } = state;
  for (let index = matches.length - 1; index >= 0; index -= 1) {
    const match = matches[index];
    const marks = state.doc.resolve(match.from).marks();
    const content = replacement
      ? state.schema.text(replacement, marks)
      : null;
    tr = content ? tr.replaceWith(match.from, match.to, content) : tr.delete(match.from, match.to);
  }
  editor.view.dispatch(tr);
  return matches.length;
}
