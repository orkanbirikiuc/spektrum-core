import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { closeSearchPanel, search, searchKeymap, searchPanelOpen } from "@codemirror/search";
import type { Extension } from "@codemirror/state";
import { EditorView, type KeyBinding, keymap } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { findPanel } from "./findPanel";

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
    fontFamily: "var(--editor-font)",
    fontSize: "var(--editor-size)",
    lineHeight: "var(--line-height)",
  },
  ".cm-content": { padding: "var(--space-2) 0 var(--space-6)", caretColor: "var(--fg-strong)" },
  ".cm-line": { padding: "0 var(--space-5)" },
  ".cm-searchMatch": { backgroundColor: "var(--match)" },
  ".cm-searchMatch-selected": { backgroundColor: "var(--match-current)" },
  ".cm-panels": {
    backgroundColor: "var(--bg)",
    color: "var(--fg)",
    fontFamily: "var(--font-ui)",
    fontSize: "var(--text-small)",
    cursor: "default",
  },
  ".cm-panels-top": { borderBottom: "1px solid var(--border)" },
  ".cm-textfield": {
    width: "14em",
    padding: "2px var(--space-2)",
    border: "1px solid var(--border)",
    borderRadius: "4px",
    backgroundColor: "var(--bg)",
    fontSize: "inherit",
    outline: "none",
    "&:focus": { borderColor: "var(--accent)" },
  },
  ".cm-button": {
    padding: "2px var(--space-2)",
    border: "1px solid var(--border)",
    borderRadius: "4px",
    backgroundColor: "var(--bg-hover)",
    backgroundImage: "none",
    fontSize: "inherit",
    "&:hover": { backgroundColor: "var(--bg-active)" },
    "&:active": { backgroundImage: "none" },
  },
});

// Escape closes the find panel first and then dismisses, from the text and from
// the panel. Every other shortcut of the app is in src/keys.ts.
function escapeKey(dismiss: () => void): KeyBinding {
  return {
    key: "Escape",
    scope: "editor search-panel",
    run: (view) => {
      if (view.composing) return false;
      if (searchPanelOpen(view.state)) return closeSearchPanel(view);
      dismiss();
      return true;
    },
  };
}

export function editorExtensions(dismiss: () => void): Extension {
  return [
    history(),
    EditorView.lineWrapping,
    indentUnit.of("  "),
    markdown({ base: markdownLanguage, completeHTMLTags: false }),
    syntaxHighlighting(highlightStyle),
    search({ top: true, createPanel: findPanel }),
    keymap.of([
      escapeKey(dismiss),
      ...searchKeymap,
      indentWithTab,
      ...defaultKeymap,
      ...historyKeymap,
    ]),
    theme,
  ];
}
