import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, indentUnit, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView, type KeyBinding, keymap } from "@codemirror/view";
import { tags } from "@lezer/highlight";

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
    fontFamily: "var(--font-mono)",
    fontSize: "var(--text-size)",
    lineHeight: "var(--line-height)",
  },
  ".cm-content": { padding: "var(--space-2) 0 var(--space-6)", caretColor: "var(--fg-strong)" },
  ".cm-line": { padding: "0 var(--space-5)" },
});

function appKeymap(commands: Commands): KeyBinding[] {
  const run = (action: () => void) => () => {
    action();
    return true;
  };
  return [
    {
      key: "Escape",
      run: (view) => {
        if (view.composing) return false;
        commands.dismiss();
        return true;
      },
    },
    { key: "Mod-t", run: run(commands.newTab) },
    { key: "Mod-w", run: run(commands.closeTab) },
    { key: "Mod-Shift-t", run: run(commands.reopenTab) },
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
}

export function editorExtensions(commands: Commands): Extension {
  return [
    history(),
    EditorView.lineWrapping,
    indentUnit.of("  "),
    markdown({ base: markdownLanguage, completeHTMLTags: false }),
    syntaxHighlighting(highlightStyle),
    keymap.of([...appKeymap(commands), indentWithTab, ...defaultKeymap, ...historyKeymap]),
    theme,
  ];
}
