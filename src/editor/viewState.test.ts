import { EditorView } from "@codemirror/view";
import { afterEach, expect, test } from "vitest";
import { parseView, readView, scrollTo } from "./viewState";

afterEach(() => document.body.replaceChildren());

test("a stored view is read back, kept inside the text", () => {
  const stored = JSON.stringify({ anchor: 2, head: 40, line: 12.9, offset: -7.5 });

  expect(parseView(stored, 100)).toEqual({ anchor: 2, head: 40, line: 12, offset: -7.5 });
  expect(parseView(stored, 10)).toEqual({ anchor: 2, head: 10, line: 10, offset: -7.5 });
  expect(parseView(JSON.stringify({ anchor: -3, head: 1, line: 0, offset: 0 }), 5)?.anchor).toBe(0);
});

test("anything that is not a whole view is no view", () => {
  for (const stored of [
    null,
    "",
    "not json",
    "null",
    "[]",
    "7",
    JSON.stringify({ anchor: 1, head: 1 }),
    JSON.stringify({ anchor: "1", head: 1, line: 0, offset: 0 }),
    JSON.stringify({ anchor: 1, head: 1, line: 0, offset: null }),
  ]) {
    expect(parseView(stored, 10)).toBeUndefined();
  }
});

// scrollTo builds by hand what CodeMirror builds in scrollSnapshot, relying on
// a field that is not part of its public interface.
test("a scroll built from stored numbers is the effect CodeMirror makes itself", () => {
  const view = new EditorView({ parent: document.body, doc: "one\ntwo\nthree" });
  view.dispatch({ selection: { anchor: 5 } });

  const rebuilt = scrollTo(readView(view));
  const snapshot = view.scrollSnapshot();

  expect(rebuilt.value).toEqual(snapshot.value);
  expect(rebuilt.value).toMatchObject({ isSnapshot: true });
  expect(readView(view)).toEqual({ anchor: 5, head: 5, line: 0, offset: 0 });
  view.destroy();
});
