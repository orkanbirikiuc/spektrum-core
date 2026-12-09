import { openSearchPanel, SearchQuery, setSearchQuery } from "@codemirror/search";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, expect, test } from "vitest";
import { editorExtensions } from "./extensions";

let view: EditorView | undefined;

afterEach(() => {
  view?.destroy();
  view = undefined;
});

function open(doc: string) {
  const unused = () => {};
  const commands = {
    dismiss: unused,
    newTab: unused,
    closeTab: unused,
    reopenTab: unused,
    nextTab: unused,
    previousTab: unused,
    goToTab: unused,
    switchTab: unused,
    openSettings: unused,
    openLibrary: unused,
    keep: unused,
    copyAndDismiss: unused,
    textSize: unused,
  };
  const editor = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc, extensions: editorExtensions(commands) }),
  });
  view = editor;
  openSearchPanel(editor);
  const field = (name: string) =>
    editor.dom.querySelector(`.find input[name=${name}]`) as HTMLInputElement;
  const type = (name: string, text: string) => {
    field(name).value = text;
    field(name).dispatchEvent(new Event("input", { bubbles: true }));
  };
  const click = (label: string) =>
    (editor.dom.querySelector(`.find button[title="${label}"]`) as HTMLButtonElement).click();
  const enter = (name: string, shiftKey = false) =>
    field(name).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", keyCode: 13, shiftKey, bubbles: true }),
    );
  const count = () => editor.dom.querySelector(".find-count")?.textContent;
  const selected = () => {
    const { from, to } = editor.state.selection.main;
    return editor.state.sliceDoc(from, to);
  };
  return {
    editor,
    field,
    type,
    click,
    enter,
    count,
    selected,
    text: () => editor.state.doc.toString(),
  };
}

test("typing counts the matches, and Enter steps through them and back", () => {
  const { type, enter, count, selected, editor } = open(
    "Deploy now.\ndeploy later.\nNo deployment.",
  );

  type("search", "deploy");
  expect(count()).toBe("3");

  enter("search");
  expect(selected()).toBe("Deploy");
  expect(count()).toBe("1 of 3");
  enter("search");
  expect(count()).toBe("2 of 3");
  enter("search", true);
  expect(count()).toBe("1 of 3");
  expect(editor.dom.querySelector(".find")).not.toBeNull();
});

test("the three ways to match narrow the count", () => {
  const { type, click, count } = open("Deploy now.\ndeploy later.\nNo deployment.");
  type("search", "deploy");

  click("Match case");
  expect(count()).toBe("2");
  click("Whole word");
  expect(count()).toBe("1");
  click("Match case");
  click("Whole word");
  click("Regular expression");
  type("search", "deploy(ment)?\\.");
  expect(count()).toBe("1");
  type("search", "deploy(");
  expect(count()).toBe("Not a pattern");
});

test("nothing found says so, and an empty field says nothing", () => {
  const { type, count } = open("some text");

  type("search", "absent");
  expect(count()).toBe("No results");
  type("search", "");
  expect(count()).toBe("");
});

test("Replace changes the match at hand, and All the rest", () => {
  const { type, click, enter, text, count } = open("one two one two one");
  type("search", "one");
  type("replace", "1");

  enter("search");
  enter("replace");
  expect(text()).toBe("1 two one two one");
  click("Replace all");

  expect(text()).toBe("1 two 1 two 1");
  expect(count()).toBe("No results");
});

test("a query set from outside the bar shows in it", () => {
  const { editor, field, click, count } = open("alpha beta alpha");

  editor.dispatch({
    effects: setSearchQuery.of(new SearchQuery({ search: "alpha", caseSensitive: true })),
  });

  expect(field("search").value).toBe("alpha");
  expect(count()).toBe("2");
  click("Match case");
  expect(count()).toBe("2");
});
