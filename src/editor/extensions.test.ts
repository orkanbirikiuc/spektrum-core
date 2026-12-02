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
  const unused = () => {};
  const commands = {
    dismiss,
    newTab: unused,
    closeTab: unused,
    reopenTab: unused,
    nextTab: unused,
    previousTab: unused,
    goToTab: unused,
  };
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc, extensions: editorExtensions(commands) }),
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
