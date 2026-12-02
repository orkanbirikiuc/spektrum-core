import { undo } from "@codemirror/commands";
import { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { afterEach, expect, test, vi } from "vitest";
import type { Buffer } from "./core";
import { type Backend, titleOf, Workspace } from "./workspace";

// A stand-in for the core that keeps buffers the way the store does.
function fakeCore(texts: string[]) {
  let made = 0;
  const fresh = (position: number): Buffer => ({ id: `new${++made}`, content: "", position });
  const open: Buffer[] = texts.map((content, position) => ({
    id: `b${position}`,
    content,
    position,
  }));
  const closed: Buffer[] = [];
  const renumber = () => {
    open.forEach((buffer, position) => {
      buffer.position = position;
    });
  };
  const backend = {
    saveBuffer: vi.fn(async (id: string, content: string) => {
      const buffer = open.find((candidate) => candidate.id === id);
      if (!buffer) throw new Error(`no buffer with id ${id}`);
      buffer.content = content;
    }),
    createBuffer: vi.fn(async () => {
      const buffer = fresh(open.length);
      open.push(buffer);
      return { ...buffer };
    }),
    closeBuffer: vi.fn(async (id: string) => {
      const index = open.findIndex((candidate) => candidate.id === id);
      const [buffer] = open.splice(index, 1);
      if (buffer?.content.trim()) closed.push(buffer);
      renumber();
      if (open.length > 0) return null;
      open.push(fresh(0));
      return { ...(open[0] as Buffer) };
    }),
    reopenBuffer: vi.fn(async () => {
      const buffer = closed.pop();
      if (!buffer) return null;
      open.splice(Math.min(buffer.position, open.length), 0, buffer);
      renumber();
      return { ...buffer };
    }),
  } satisfies Backend;
  return { backend, open, closed };
}

let unmount: (() => void) | undefined;

afterEach(() => {
  unmount?.();
  unmount = undefined;
  document.body.replaceChildren();
});

function setup(texts: string[]) {
  const core = fakeCore(texts);
  const onProblem = vi.fn();
  const workspace = new Workspace(
    core.backend,
    core.open.map((buffer) => ({ ...buffer })),
    {
      onDismiss: () => {},
      onProblem,
    },
  );
  unmount = workspace.mount(document.body);
  const view = () => (workspace as unknown as { view: EditorView }).view;
  const type = (text: string) => {
    const end = view().state.doc.length;
    view().dispatch({ changes: { from: end, insert: text }, userEvent: "input.type" });
  };
  const titles = () => workspace.getTabs().tabs.map((tab) => tab.title);
  const text = () => view().state.doc.toString();
  return { workspace, core, onProblem, view, type, titles, text };
}

test("the title is the first line with text, without heading marks", () => {
  expect(titleOf(Text.of(["", "  ", "## Plan for today", "more"]))).toBe("Plan for today");
  expect(titleOf(Text.of(["#hashtag stays"]))).toBe("#hashtag stays");
  expect(titleOf(Text.of(["", ""]))).toBe("");
});

test("tabs open in order with the first one active", () => {
  const { workspace, titles, text } = setup(["alpha", "beta"]);

  expect(titles()).toEqual(["alpha", "beta"]);
  expect(workspace.getTabs().activeId).toBe("b0");
  expect(text()).toBe("alpha");
});

test("typing renames the tab and is saved under the active buffer", async () => {
  const { workspace, core, type, titles } = setup(["", "beta"]);
  const changed = vi.fn();
  workspace.subscribe(changed);

  type("# Draft");
  workspace.activate("b1");
  type("!");
  await vi.waitFor(() => expect(core.backend.saveBuffer).toHaveBeenCalledTimes(2));

  expect(titles()).toEqual(["Draft", "beta!"]);
  expect(changed).toHaveBeenCalled();
  expect(core.open.map((buffer) => buffer.content)).toEqual(["# Draft", "beta!"]);
});

test("each tab keeps its own text, selection and undo history", () => {
  const { workspace, view, type, text } = setup(["alpha", "beta"]);

  type(" one");
  view().dispatch({ selection: { anchor: 2 } });
  workspace.activate("b1");
  type(" two");
  workspace.activate("b0");

  expect(text()).toBe("alpha one");
  expect(view().state.selection.main.head).toBe(2);
  undo(view());
  expect(text()).toBe("alpha");

  workspace.activate("b1");
  expect(text()).toBe("beta two");
});

test("a new tab goes to the end and takes the focus", async () => {
  const { workspace, titles, text } = setup(["alpha"]);

  await workspace.newTab();

  expect(titles()).toEqual(["alpha", ""]);
  expect(workspace.getTabs().activeId).toBe("new1");
  expect(text()).toBe("");
});

test("closing saves the last keystrokes first, then shows the neighbour", async () => {
  const { workspace, core, type, titles, text } = setup(["alpha", "beta", "gamma"]);
  workspace.activate("b1");
  type(" unsaved");

  await workspace.closeTab();

  expect(core.closed.map((buffer) => buffer.content)).toEqual(["beta unsaved"]);
  expect(titles()).toEqual(["alpha", "gamma"]);
  expect(workspace.getTabs().activeId).toBe("b2");
  expect(text()).toBe("gamma");
});

test("closing a tab in the background leaves the active one alone", async () => {
  const { workspace, titles, text } = setup(["alpha", "beta"]);

  await workspace.closeTab("b1");

  expect(titles()).toEqual(["alpha"]);
  expect(text()).toBe("alpha");
});

test("closing the last tab leaves a fresh empty one", async () => {
  const { workspace, titles, text } = setup(["alpha"]);

  await workspace.closeTab();

  expect(titles()).toEqual([""]);
  expect(workspace.getTabs().activeId).toBe("new1");
  expect(text()).toBe("");
});

test("reopening brings the closed tab back where it was", async () => {
  const { workspace, titles, text } = setup(["alpha", "beta", "gamma"]);
  await workspace.closeTab("b1");

  await workspace.reopenTab();

  expect(titles()).toEqual(["alpha", "beta", "gamma"]);
  expect(workspace.getTabs().activeId).toBe("b1");
  expect(text()).toBe("beta");
});

test("reopening with nothing closed changes nothing", async () => {
  const { workspace, titles, onProblem } = setup(["alpha"]);

  await workspace.reopenTab();

  expect(titles()).toEqual(["alpha"]);
  expect(onProblem).not.toHaveBeenCalled();
});

test("a failed operation is reported and the tabs stay as they were", async () => {
  const { workspace, core, titles, onProblem } = setup(["alpha"]);
  core.backend.createBuffer.mockRejectedValueOnce(new Error("disk full"));

  await workspace.newTab();

  expect(titles()).toEqual(["alpha"]);
  expect(onProblem).toHaveBeenCalledWith("Could not open a new tab: Error: disk full");
});
