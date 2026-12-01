import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, indentUnit, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { tags } from "@lezer/highlight";

const highlightStyle = HighlightStyle.define([
  { tag: tags.heading, fontWeight: "600", color: "var(--fg-strong)" },
  { tag: tags.strong, fontWeight: "600", color: "var(--fg-strong)" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: [tags.link, tags.url], color: "var(--accent)" },
  { tag: tags.monospace, color: "var(--fg-code)" },
  { tag: tags.quote, color: "var(--fg-muted)" },
  { tag: [tags.processingInstruction, tags.contentSeparator, tags.meta], color: "var(--fg-faint)" },
  { tag: [tags.tagName, tags.angleBracket, tags.attributeName], color: "var(--fg-muted)" },
  { tag: tags.comment, color: "var(--fg-faint)" },
]);

const theme = EditorView.theme({
  "&": { height: "100%", color: "var(--fg)", backgroundColor: "transparent" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    fontSize: "var(--text-size)",
    lineHeight: "var(--line-height)",
  },
  ".cm-content": { padding: "var(--space-2) 0 var(--space-6)", caretColor: "var(--fg-strong)" },
  ".cm-line": { padding: "0 var(--space-5)" },
});

export function editorExtensions({ onDismiss }: { onDismiss: () => void }): Extension {
  return [
    history(),
    EditorView.lineWrapping,
    indentUnit.of("  "),
    markdown({ base: markdownLanguage, completeHTMLTags: false }),
    syntaxHighlighting(highlightStyle),
    keymap.of([
      {
        key: "Escape",
        run: (view) => {
          if (view.composing) return false;
          onDismiss();
          return true;
        },
      },
      indentWithTab,
      ...defaultKeymap,
      ...historyKeymap,
    ]),
    theme,
  ];
}
