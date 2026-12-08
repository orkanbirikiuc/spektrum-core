import { undo } from "@codemirror/commands";
import { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { afterEach, expect, test, vi } from "vitest";
import type { Buffer } from "./core";
import { type Backend, titleOf, Workspace } from "./workspace";

type Saved = { active?: string; views?: Record<string, string> };

const viewAt = (anchor: number, head = anchor) =>
  JSON.stringify({ anchor, head, line: 0, offset: 0 });

// A stand-in for the core that keeps buffers the way the store does.
function fakeCore(texts: string[], views: Record<string, string> = {}) {
  let made = 0;
  const fresh = (position: number): Buffer => ({
    id: `new${++made}`,
    content: "",
    position,
    view: null,
  });
  const open: Buffer[] = texts.map((content, position) => ({
    id: `b${position}`,
    content,
    position,
    view: views[`b${position}`] ?? null,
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
    reopenBuffer: vi.fn(async (id?: string) => {
      const index = id === undefined ? closed.length - 1 : closed.findIndex((b) => b.id === id);
      if (id !== undefined && index === -1) throw new Error(`no buffer with id ${id}`);
      const [buffer] = closed.splice(index, 1);
      if (!buffer) return null;
      const position = id === undefined ? Math.min(buffer.position, open.length) : open.length;
      open.splice(position, 0, buffer);
      renumber();
      return { ...buffer };
    }),
    closedBuffers: vi.fn(async (query: string) =>
      closed
        .filter((buffer) => buffer.content.toLowerCase().includes(query.toLowerCase()))
        .reverse()
        .map((buffer, index) => ({
          id: buffer.id,
          head: buffer.content,
          excerpt: query ? buffer.content : null,
          closed_at: 1000 - index,
        })),
    ),
    saveView: vi.fn(async (id: string, view: string) => {
      const buffer = open.find((candidate) => candidate.id === id);
      if (buffer) buffer.view = view;
    }),
    setActive: vi.fn(async (_id: string) => {}),
  } satisfies Backend;
  return { backend, open, closed };
}

let unmount: (() => void) | undefined;

afterEach(() => {
  unmount?.();
  unmount = undefined;
  document.body.replaceChildren();
});

function setup(texts: string[], saved: Saved = {}) {
  const core = fakeCore(texts, saved.views);
  const onProblem = vi.fn();
  const onDismiss = vi.fn();
  const onCopy = vi.fn(async (_text: string) => {});
  const workspace = new Workspace(
    core.backend,
    {
      buffers: core.open.map((buffer) => ({ ...buffer })),
      active: saved.active ?? null,
      settings: null,
    },
    {
      onDismiss,
      onSwitcher: () => {},
      onSettings: () => {},
      onCopy,
      onTextSize: () => {},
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
  const cursor = () => {
    const { anchor, head } = view().state.selection.main;
    return [anchor, head];
  };
  const press = (key: string, keyCode: number, init: KeyboardEventInit = {}) =>
    view().contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", { key, keyCode, bubbles: true, cancelable: true, ...init }),
    );
  return {
    workspace,
    core,
    onProblem,
    onDismiss,
    onCopy,
    view,
    type,
    titles,
    text,
    cursor,
    press,
  };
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

test("a launch brings back the tab in front and every tab's cursor", () => {
  const { workspace, text, cursor } = setup(["alpha", "beta"], {
    active: "b1",
    views: { b0: viewAt(1, 3), b1: viewAt(2) },
  });

  expect(workspace.getTabs().activeId).toBe("b1");
  expect(text()).toBe("beta");
  expect(cursor()).toEqual([2, 2]);

  workspace.activate("b0");
  expect(cursor()).toEqual([1, 3]);
});

test("what was saved is used only as far as it still fits", () => {
  const { workspace, cursor } = setup(["alpha", "beta"], {
    active: "closed since",
    views: { b0: viewAt(2, 99), b1: "not a view" },
  });

  expect(workspace.getTabs().activeId).toBe("b0");
  expect(cursor()).toEqual([2, 5]);

  workspace.activate("b1");
  expect(cursor()).toEqual([0, 0]);
});

test("the cursor and the tab in front are saved as they change", async () => {
  const { workspace, core, view } = setup(["alpha", "beta"]);

  view().dispatch({ selection: { anchor: 1, head: 4 } });
  await vi.waitFor(() => expect(core.backend.saveView).toHaveBeenCalled());
  workspace.activate("b1");
  await vi.waitFor(() => expect(core.backend.setActive).toHaveBeenLastCalledWith("b1"));

  expect(core.backend.saveView).toHaveBeenLastCalledWith("b0", expect.any(String));
  expect(JSON.parse(core.open[0]?.view ?? "")).toMatchObject({ anchor: 1, head: 4 });
});

test("a reopened tab has its cursor back", async () => {
  const { workspace, view, text, cursor } = setup(["alpha", "beta"]);
  workspace.activate("b1");
  view().dispatch({ selection: { anchor: 3 } });
  await workspace.closeTab();

  await workspace.reopenTab();

  expect(text()).toBe("beta");
  expect(cursor()).toEqual([3, 3]);
});

test("the switcher finds open tabs by title or text, in strip order, from unsaved text too", () => {
  const { workspace, type } = setup(["alpha", "# Beta\nholds the needle", "gamma"]);
  type(" with a fresh needle");

  expect(workspace.findOpen("")).toEqual([
    { id: "b0", title: "alpha with a fresh needle" },
    { id: "b1", title: "Beta" },
    { id: "b2", title: "gamma" },
  ]);
  expect(workspace.findOpen("NEEDLE")).toEqual([
    { id: "b0", title: "alpha with a fresh needle" },
    { id: "b1", title: "Beta", excerpt: "holds the needle" },
  ]);
});

test("the switcher lists closed tabs by title, most recently closed first", async () => {
  const { workspace } = setup(["alpha", "## Beta\nmore", "gamma"]);
  await workspace.closeTab("b1");
  await workspace.closeTab("b2");

  expect(await workspace.findClosed("")).toEqual([
    { id: "b2", title: "gamma", closedAt: 1000 },
    { id: "b1", title: "Beta", closedAt: 999 },
  ]);
  expect(await workspace.findClosed("more")).toEqual([
    { id: "b1", title: "Beta", closedAt: 1000, excerpt: "## Beta\nmore" },
  ]);
  expect(await workspace.findClosed("BETA")).toEqual([{ id: "b1", title: "Beta", closedAt: 1000 }]);
});

test("a closed tab picked by id comes back as the last tab, in front", async () => {
  const { workspace, titles, text } = setup(["alpha", "beta", "gamma"]);
  await workspace.closeTab("b0");
  await workspace.closeTab("b1");

  await workspace.reopenTab("b0");

  expect(titles()).toEqual(["gamma", "alpha"]);
  expect(workspace.getTabs().activeId).toBe("b0");
  expect(text()).toBe("alpha");
});

test("copy and hide takes the selection, or the whole text, and hides once it is copied", async () => {
  const { view, onCopy, onDismiss, press } = setup(["first line\nsecond line"]);

  press("C", 67, { ctrlKey: true, shiftKey: true });
  await Promise.resolve();
  expect(onCopy).toHaveBeenLastCalledWith("first line\nsecond line");
  expect(onDismiss).toHaveBeenCalledOnce();

  view().dispatch({ selection: { anchor: 0, head: 5 } });
  press("C", 67, { ctrlKey: true, shiftKey: true });
  await Promise.resolve();
  expect(onCopy).toHaveBeenLastCalledWith("first");
  expect(view().state.doc.toString()).toBe("first line\nsecond line");
});

test("a copy that fails is reported and the window stays", async () => {
  const { onCopy, onDismiss, onProblem, press } = setup(["text"]);
  onCopy.mockRejectedValueOnce("denied");

  press("C", 67, { ctrlKey: true, shiftKey: true });
  await Promise.resolve();
  await Promise.resolve();

  expect(onDismiss).not.toHaveBeenCalled();
  expect(onProblem).toHaveBeenCalledWith("Not copied: denied");
});
