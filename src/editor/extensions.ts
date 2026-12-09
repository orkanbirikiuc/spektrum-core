import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { closeSearchPanel, search, searchKeymap, searchPanelOpen } from "@codemirror/search";
import type { Extension } from "@codemirror/state";
import { EditorView, type KeyBinding, keymap } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { findPanel } from "./findPanel";

// What the keyboard can ask for beyond editing. The editor always has the
// focus, so every app shortcut is bound here.
export type Commands = {
  dismiss: () => void;
  newTab: () => void;
  closeTab: () => void;
  reopenTab: () => void;
  nextTab: () => void;
  previousTab: () => void;
  // Zero-based. Past the end means the last tab.
  goToTab: (index: number) => void;
  // Opens the list of every tab, open and closed.
  switchTab: () => void;
  openSettings: () => void;
  // Opens the library of kept texts.
  openLibrary: () => void;
  // Keeps the selection, the working copy or the whole tab in the library.
  keep: () => void;
  // Copies the selection, or the whole text when nothing is selected, then dismisses.
  copyAndDismiss: (text: string) => void;
  // One step larger or smaller, or with no step back to the default size.
  textSize: (step: number) => void;
};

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

function appKeymap(commands: Commands): KeyBinding[] {
  const run = (action: () => void) => () => {
    action();
    return true;
  };
  const bindings: KeyBinding[] = [
    {
      key: "Escape",
      run: (view) => {
        if (view.composing) return false;
        if (searchPanelOpen(view.state)) return closeSearchPanel(view);
        commands.dismiss();
        return true;
      },
    },
    { key: "Mod-t", run: run(commands.newTab) },
    { key: "Mod-w", run: run(commands.closeTab) },
    { key: "Mod-Shift-t", run: run(commands.reopenTab) },
    { key: "Mod-p", run: run(commands.switchTab) },
    { key: "Mod-,", run: run(commands.openSettings) },
    { key: "Mod-k", run: run(commands.openLibrary) },
    { key: "Mod-s", run: run(commands.keep) },
    { key: "Mod-=", run: run(() => commands.textSize(1)) },
    { key: "Mod-+", run: run(() => commands.textSize(1)) },
    { key: "Mod--", run: run(() => commands.textSize(-1)) },
    { key: "Mod-0", run: run(() => commands.textSize(0)) },
    {
      key: "Mod-Shift-c",
      run: (view) => {
        const { from, to, empty } = view.state.selection.main;
        commands.copyAndDismiss(empty ? view.state.doc.toString() : view.state.sliceDoc(from, to));
        return true;
      },
    },
    { key: "Ctrl-Tab", run: run(commands.nextTab) },
    { key: "Ctrl-Shift-Tab", run: run(commands.previousTab) },
    { mac: "Cmd-}", win: "Ctrl-PageDown", run: run(commands.nextTab) },
    { mac: "Cmd-{", win: "Ctrl-PageUp", run: run(commands.previousTab) },
    ...[1, 2, 3, 4, 5, 6, 7, 8].map((digit) => ({
      key: `Mod-${digit}`,
      run: run(() => commands.goToTab(digit - 1)),
    })),
    { key: "Mod-9", run: run(() => commands.goToTab(Number.POSITIVE_INFINITY)) },
  ];
  // The find panel holds the focus while it is typed in. These work from there too.
  return bindings.map((binding) => ({ ...binding, scope: "editor search-panel" }));
}

export function editorExtensions(commands: Commands): Extension {
  return [
    history(),
    EditorView.lineWrapping,
    indentUnit.of("  "),
    markdown({ base: markdownLanguage, completeHTMLTags: false }),
    syntaxHighlighting(highlightStyle),
    search({ top: true, createPanel: findPanel }),
    keymap.of([
      ...appKeymap(commands),
      ...searchKeymap,
      indentWithTab,
      ...defaultKeymap,
      ...historyKeymap,
    ]),
    theme,
  ];
}
