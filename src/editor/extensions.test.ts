import { openSearchPanel, searchPanelOpen } from "@codemirror/search";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, expect, test, vi } from "vitest";
import { editorExtensions } from "./extensions";

let view: EditorView | undefined;

afterEach(() => {
  view?.destroy();
  view = undefined;
});

function mount(dismiss: () => void, doc = ""): EditorView {
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc, extensions: editorExtensions(dismiss) }),
  });
  return view;
}

function press(target: EditorView, key: string, keyCode: number) {
  target.contentDOM.dispatchEvent(
    new KeyboardEvent("keydown", { key, keyCode, bubbles: true, cancelable: true }),
  );
}

test("Escape dismisses and leaves the text alone", () => {
  const onDismiss = vi.fn();
  const editor = mount(onDismiss, "keep me");

  press(editor, "Escape", 27);

  expect(onDismiss).toHaveBeenCalledOnce();
  expect(editor.state.doc.toString()).toBe("keep me");
});

test("other keys do not dismiss", () => {
  const onDismiss = vi.fn();
  const editor = mount(onDismiss);

  press(editor, "Enter", 13);

  expect(onDismiss).not.toHaveBeenCalled();
});

test("Escape closes the find panel first, and dismisses only after that", () => {
  const onDismiss = vi.fn();
  const editor = mount(onDismiss, "find me");
  openSearchPanel(editor);

  press(editor, "Escape", 27);

  expect(searchPanelOpen(editor.state)).toBe(false);
  expect(onDismiss).not.toHaveBeenCalled();

  press(editor, "Escape", 27);

  expect(onDismiss).toHaveBeenCalledOnce();
});

test("Escape closes the find panel while its field has the focus", () => {
  const onDismiss = vi.fn();
  const editor = mount(onDismiss, "find me");
  openSearchPanel(editor);
  const field = editor.dom.querySelector<HTMLInputElement>("input[name=search]");
  if (!field) throw new Error("the find panel has no search field");

  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true }));

  expect(searchPanelOpen(editor.state)).toBe(false);
  expect(onDismiss).not.toHaveBeenCalled();
});
