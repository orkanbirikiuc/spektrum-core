import { undo } from "@codemirror/commands";
import { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { afterEach, expect, test, vi } from "vitest";
import type { Buffer, Item, Link } from "./core";
import { type Backend, type KeepAsk, titleOf, Workspace } from "./workspace";

// What a launch finds: the tab in front, cursors, the kept texts, and which
// tabs are working copies of which.
type Saved = {
  active?: string;
  views?: Record<string, string>;
  items?: Item[];
  links?: Record<string, Link>;
};

const kept = (id: string, content: string, revision = 1): Item => ({
  id,
  name: `Name of ${id}`,
  content,
  group: null,
  color: null,
  revision,
});

const viewAt = (anchor: number, head = anchor) =>
  JSON.stringify({ anchor, head, line: 0, offset: 0 });

// A stand-in for the core that keeps buffers the way the store does.
function fakeCore(texts: string[], saved: Saved = {}) {
  let made = 0;
  const fresh = (position: number): Buffer => ({
    id: `new${++made}`,
    content: "",
    position,
    view: null,
    link: null,
  });
  const open: Buffer[] = texts.map((content, position) => ({
    id: `b${position}`,
    content,
    position,
    view: saved.views?.[`b${position}`] ?? null,
    link: saved.links?.[`b${position}`] ?? null,
  }));
  const items = new Map((saved.items ?? []).map((item) => [item.id, { ...item }]));
  const held = (id: string) => {
    const item = items.get(id);
    if (!item) throw new Error(`no kept text with id ${id}`);
    return item;
  };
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
    item: vi.fn(async (id: string) => {
      const item = items.get(id);
      return item ? { ...item } : null;
    }),
    keepNew: vi.fn(
      async (name: string, content: string, group: string | null, buffer: string | null) => {
        const item: Item = { ...kept(`i${items.size + 1}`, content), name, group };
        items.set(item.id, item);
        const tab = open.find((candidate) => candidate.id === buffer);
        if (tab) tab.link = { item: { ...item }, revision: 1 };
        return { ...item };
      },
    ),
    keep: vi.fn(async (id: string, content: string, base: number, _buffer: string | null) => {
      const item = held(id);
      if (item.revision !== base) return { outcome: "moved" as const, item: { ...item } };
      if (item.content !== content) {
        item.content = content;
        item.revision += 1;
      }
      return { outcome: "done" as const, item: { ...item } };
    }),
    describeItem: vi.fn(
      async (id: string, name: string, group: string | null, color: string | null) => ({
        ...Object.assign(held(id), { name, group, color }),
      }),
    ),
    removeItem: vi.fn(async (id: string) => {
      items.delete(id);
    }),
    openItem: vi.fn(async (id: string) => {
      const item = held(id);
      const copy = open.find((buffer) => buffer.link?.item.id === id) ?? {
        ...fresh(open.length),
        content: item.content,
        link: { item: { ...item }, revision: item.revision },
      };
      if (!open.includes(copy)) open.push(copy);
      return { ...copy };
    }),
    rebaseCopy: vi.fn(async (_buffer: string, _revision: number) => {}),
    itemUsed: vi.fn(async (_id: string) => {}),
  } satisfies Backend;
  return { backend, open, closed, items };
}

let unmount: (() => void) | undefined;

afterEach(() => {
  unmount?.();
  unmount = undefined;
  document.body.replaceChildren();
});

function setup(texts: string[], saved: Saved = {}) {
  const core = fakeCore(texts, saved);
  const onText = vi.fn();
  const onProblem = vi.fn();
  const onDismiss = vi.fn();
  const onCopy = vi.fn(async (_text: string) => {});
  const onKeep = vi.fn((_ask: KeepAsk) => {});
  const onNotice = vi.fn((_message: string) => {});
  const workspace = new Workspace(
    core.backend,
    {
      buffers: core.open.map((buffer) => ({ ...buffer })),
      active: saved.active ?? null,
      settings: null,
    },
    {
      onDismiss,
      onText,
      onKeep,
      onNotice,
      onCopy,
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
  // How each tab stands to the library: undefined for a tab that is no working copy.
  const copies = () => workspace.getTabs().tabs.map((tab) => tab.item?.state);
  const text = () => view().state.doc.toString();
  const cursor = () => {
    const { anchor, head } = view().state.selection.main;
    return [anchor, head];
  };
  return {
    workspace,
    core,
    onText,
    onProblem,
    onDismiss,
    onCopy,
    onKeep,
    onNotice,
    copies,
    view,
    type,
    titles,
    text,
    cursor,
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
  const { workspace, view, onCopy, onDismiss } = setup(["first line\nsecond line"]);

  workspace.copyAndDismiss();
  await Promise.resolve();
  expect(onCopy).toHaveBeenLastCalledWith("first line\nsecond line");
  expect(onDismiss).toHaveBeenCalledOnce();

  view().dispatch({ selection: { anchor: 0, head: 5 } });
  workspace.copyAndDismiss();
  await Promise.resolve();
  expect(onCopy).toHaveBeenLastCalledWith("first");
  expect(view().state.doc.toString()).toBe("first line\nsecond line");
});

test("a copy that fails is reported and the window stays", async () => {
  const { workspace, onCopy, onDismiss, onProblem } = setup(["text"]);
  onCopy.mockRejectedValueOnce("denied");

  workspace.copyAndDismiss();
  await Promise.resolve();
  await Promise.resolve();

  expect(onDismiss).not.toHaveBeenCalled();
  expect(onProblem).toHaveBeenCalledWith("Not copied: denied");
});

test("a kept text goes in where the cursor is, in place of the selection", async () => {
  const { workspace, core, view, text } = setup(["say hello to them"], {
    items: [kept("i1", "everyone\nhere")],
  });
  view().dispatch({ selection: { anchor: 13, head: 17 } });

  await workspace.insertItem("i1");

  expect(text()).toBe("say hello to everyone\nhere");
  expect(view().state.selection.main.head).toBe(26);
  expect(core.backend.itemUsed).toHaveBeenCalledWith("i1");
  expect(workspace.getTabs().tabs[0]?.item).toBeUndefined();
});

test("texts inserted to stay each end in a blank line, ready for the next", async () => {
  const { workspace, text } = setup([""], {
    items: [kept("i1", "first block\n"), kept("i2", "second block")],
  });

  await workspace.insertItem("i1", true);
  await workspace.insertItem("i2", true);

  expect(text()).toBe("first block\n\nsecond block\n\n");
});

test("a kept text that is gone by now is reported and nothing is inserted", async () => {
  const { workspace, text, onProblem } = setup(["text"]);

  await workspace.insertItem("gone");

  expect(text()).toBe("text");
  expect(onProblem).toHaveBeenCalledWith(
    "Could not insert the text: Error: it is no longer in the library",
  );
});

test("copying a kept text hides the window once it is on the clipboard", async () => {
  const { workspace, onCopy, onDismiss, onProblem } = setup(["text"], {
    items: [kept("i1", "kept words")],
  });

  await workspace.copyItem("i1");
  expect(onCopy).toHaveBeenCalledWith("kept words");
  expect(onDismiss).toHaveBeenCalledOnce();

  onCopy.mockRejectedValueOnce("denied");
  await workspace.copyItem("i1");
  expect(onDismiss).toHaveBeenCalledOnce();
  expect(onProblem).toHaveBeenCalledWith("Not copied: denied");
});

test("opening a kept text shows one working copy under its name", async () => {
  const { workspace, core, titles, copies, text } = setup(["alpha"], {
    items: [kept("i1", "kept words")],
  });

  await workspace.openItem("i1");
  workspace.activate("b0");
  await workspace.openItem("i1");

  expect(titles()).toEqual(["alpha", "Name of i1"]);
  expect(copies()).toEqual([undefined, "kept"]);
  expect(workspace.getTabs().activeId).toBe("new1");
  expect(text()).toBe("kept words");
  expect(core.open).toHaveLength(2);
});

test("Mod+S on a plain tab asks for a name, and keeping makes it a working copy", async () => {
  const { workspace, core, titles, copies, onKeep, onNotice } = setup(["# Draft\nbody"]);

  workspace.keep();
  expect(onKeep).toHaveBeenCalledWith({
    kind: "name",
    text: "# Draft\nbody",
    suggested: "Draft",
    group: null,
    tab: "b0",
  });

  await workspace.keepNew("Review request", "Templates", "# Draft\nbody", "b0");

  expect(core.items.get("i1")).toMatchObject({ content: "# Draft\nbody", group: "Templates" });
  expect(titles()).toEqual(["Review request"]);
  expect(copies()).toEqual(["kept"]);
  expect(onNotice).toHaveBeenCalledWith("Kept as “Review request”");
});

test("Mod+S with a selection keeps only that and leaves the tab as it was", async () => {
  const { workspace, view, titles, copies, onKeep } = setup(["intro\nthe part\noutro"]);
  view().dispatch({ selection: { anchor: 6, head: 14 } });

  workspace.keep();
  expect(onKeep).toHaveBeenCalledWith({
    kind: "name",
    text: "the part",
    suggested: "the part",
    group: null,
    tab: null,
  });

  await workspace.keepNew("Part", null, "the part", null);

  expect(titles()).toEqual(["intro"]);
  expect(copies()).toEqual([undefined]);
});

test("Mod+S on an empty tab keeps nothing", () => {
  const { workspace, onKeep } = setup(["  \n"]);

  workspace.keep();

  expect(onKeep).not.toHaveBeenCalled();
});

test("typing in a working copy never changes the kept text until Mod+S", async () => {
  const item = kept("i1", "kept words");
  const { workspace, core, type, copies, onKeep, onNotice } = setup(["kept words"], {
    items: [item],
    links: { b0: { item, revision: 1 } },
  });
  expect(copies()).toEqual(["kept"]);

  type(", and more");
  await vi.waitFor(() => expect(core.backend.saveBuffer).toHaveBeenCalled());
  expect(copies()).toEqual(["edited"]);
  expect(core.items.get("i1")?.content).toBe("kept words");

  workspace.keep();
  await vi.waitFor(() => expect(copies()).toEqual(["kept"]));

  expect(core.items.get("i1")).toMatchObject({ content: "kept words, and more", revision: 2 });
  expect(core.backend.keep).toHaveBeenCalledWith("i1", "kept words, and more", 1, "b0");
  expect(onKeep).not.toHaveBeenCalled();
  expect(onNotice).toHaveBeenCalledWith("Kept “Name of i1”");
});

test("Mod+S on a working copy that holds the kept text only says so", () => {
  const item = kept("i1", "kept words");
  const { workspace, core, onNotice } = setup(["kept words"], {
    items: [item],
    links: { b0: { item, revision: 1 } },
  });

  workspace.keep();

  expect(core.backend.keep).not.toHaveBeenCalled();
  expect(onNotice).toHaveBeenCalledWith("“Name of i1” is already kept");
});

test("a copy of an earlier text asks before it replaces a later one", async () => {
  const item = kept("i1", "the later text", 2);
  const { workspace, core, copies, onKeep } = setup(["an edit of the first text"], {
    items: [item],
    links: { b0: { item, revision: 1 } },
  });
  expect(copies()).toEqual(["behind"]);

  workspace.keep();
  expect(onKeep).toHaveBeenCalledWith({
    kind: "moved",
    text: "an edit of the first text",
    tab: "b0",
    item,
  });
  expect(core.backend.keep).not.toHaveBeenCalled();

  await workspace.keepChanges("b0", true);

  expect(core.items.get("i1")).toMatchObject({ content: "an edit of the first text", revision: 3 });
  expect(copies()).toEqual(["kept"]);
});

test("a keep the core refuses changes nothing and asks what to do", async () => {
  const item = kept("i1", "kept words");
  const { workspace, core, type, copies, onKeep } = setup(["kept words"], {
    items: [item],
    links: { b0: { item, revision: 1 } },
  });
  // The library moved on without this page hearing of it.
  Object.assign(core.items.get("i1") ?? {}, { content: "kept elsewhere", revision: 2 });
  type("!");

  await workspace.keepChanges("b0");

  expect(core.items.get("i1")?.content).toBe("kept elsewhere");
  expect(copies()).toEqual(["behind"]);
  expect(onKeep).toHaveBeenCalledWith({
    kind: "moved",
    text: "kept words!",
    tab: "b0",
    item: { ...item, content: "kept elsewhere", revision: 2 },
  });
});

test("keeping in one working copy leaves an older copy of the same text behind", async () => {
  const item = kept("i1", "kept words");
  const { workspace, type, copies } = setup(["kept words", "kept words"], {
    items: [item],
    links: { b0: { item, revision: 1 }, b1: { item, revision: 1 } },
  });
  workspace.activate("b1");
  type(" in the second");
  workspace.activate("b0");
  type(" in the first");

  await workspace.keepChanges("b0");

  expect(copies()).toEqual(["kept", "behind"]);
});

test("a copy left behind can take the library's text, and undo brings its own back", async () => {
  const item = kept("i1", "the later text", 2);
  const { workspace, core, view, text, copies } = setup(["an edit of the first text"], {
    items: [item],
    links: { b0: { item, revision: 1 } },
  });

  workspace.takeKept();

  expect(text()).toBe("the later text");
  expect(copies()).toEqual(["kept"]);
  expect(core.backend.rebaseCopy).toHaveBeenCalledWith("b0", 2);

  undo(view());
  expect(text()).toBe("an edit of the first text");
  expect(copies()).toEqual(["edited"]);
});

test("a kept text can be renamed, grouped and coloured from its working copy", async () => {
  const item = kept("i1", "kept words");
  const { workspace, core, titles } = setup(["kept words"], {
    items: [item],
    links: { b0: { item, revision: 1 } },
  });

  await workspace.describeItem("i1", { name: "Environment" });
  await workspace.describeItem("i1", { group: "Blocks", color: "blue" });

  expect(titles()).toEqual(["Environment"]);
  expect(workspace.getTabs().tabs[0]?.item).toEqual({
    id: "i1",
    name: "Environment",
    group: "Blocks",
    color: "blue",
    state: "kept",
  });
  expect(core.backend.describeItem).toHaveBeenLastCalledWith("i1", "Environment", "Blocks", "blue");
});

test("removing a kept text leaves its working copy as a plain tab with its text", async () => {
  const item = kept("i1", "# Kept words\nmore");
  const { workspace, core, titles, copies, text, onNotice } = setup(["# Kept words\nmore"], {
    items: [item],
    links: { b0: { item, revision: 1 } },
  });

  await workspace.removeItem("i1");

  expect(core.items.has("i1")).toBe(false);
  expect(titles()).toEqual(["Kept words"]);
  expect(copies()).toEqual([undefined]);
  expect(text()).toBe("# Kept words\nmore");
  expect(onNotice).toHaveBeenCalledWith("Removed from the library. The text stays in this tab.");
});

test("the switcher finds a working copy by its item's name", () => {
  const item = kept("i1", "kept words");
  const { workspace } = setup(["alpha", "kept words"], {
    items: [item],
    links: { b1: { item, revision: 1 } },
  });

  expect(workspace.findOpen("name of")).toEqual([{ id: "b1", title: "Name of i1" }]);
});

test("when sync changes the library, working copies learn of it and a removed text frees its tab", async () => {
  const [first, second] = [kept("i1", "first text"), kept("i2", "# Second\nmore")];
  const { workspace, core, titles, copies, text } = setup(
    ["first text", "# Second\nmore", "plain"],
    {
      items: [first, second],
      links: { b0: { item: first, revision: 1 }, b1: { item: second, revision: 1 } },
    },
  );
  // Another device rewrote and renamed the first text, and removed the second.
  Object.assign(core.items.get("i1") ?? {}, {
    name: "Renamed elsewhere",
    content: "rewritten elsewhere",
    revision: 2,
  });
  core.items.delete("i2");

  await workspace.refreshItems();

  expect(titles()).toEqual(["Renamed elsewhere", "Second", "plain"]);
  expect(copies()).toEqual(["behind", undefined, undefined]);
  expect(text()).toBe("first text");

  workspace.takeKept();
  expect(text()).toBe("rewritten elsewhere");
  expect(copies()).toEqual(["kept", undefined, undefined]);
});

test("a short strip shows the tabs last in front, in their order, and the keys go by it", async () => {
  const { workspace, core } = setup(["a", "b", "c", "d", "e"]);
  const shown = () => workspace.getTabs().shown;
  workspace.setRoom(3);
  // Of tabs never seen, the later ones stand in.
  expect(shown()).toEqual(["b0", "b3", "b4"]);

  workspace.activate("b1");
  expect(shown()).toEqual(["b0", "b1", "b4"]);
  workspace.step(1);
  expect(workspace.getTabs().activeId).toBe("b4");
  workspace.step(1);
  expect(workspace.getTabs().activeId).toBe("b0");
  workspace.goTo(1);
  expect(workspace.getTabs().activeId).toBe("b1");
  expect(shown()).toEqual(["b0", "b1", "b4"]);

  // Closing goes to a neighbour in sight, and another tab takes the room.
  await workspace.closeTab("b1");
  expect(workspace.getTabs().activeId).toBe("b4");
  expect(shown()).toEqual(["b0", "b3", "b4"]);
  workspace.setRoom(undefined);
  expect(shown()).toHaveLength(4);
  await vi.waitFor(() => expect(core.open[0]?.view).toContain("seen"));
});

test("the tabs last in front are known again after a launch", () => {
  const seen = (at: number) => JSON.stringify({ anchor: 0, head: 0, line: 0, offset: 0, seen: at });
  const { workspace } = setup(["a", "b", "c", "d"], {
    active: "b3",
    views: { b0: seen(5), b1: seen(9), b2: seen(1) },
  });
  workspace.setRoom(2);
  expect(workspace.getTabs().shown).toEqual(["b1", "b3"]);
});

test("closing the tabs not in the strip keeps their text", async () => {
  const { workspace, core, onNotice } = setup(["a", "b", "c", "d"]);
  workspace.setRoom(2);
  await workspace.closeHidden();
  expect(workspace.getTabs().tabs.map((tab) => tab.id)).toEqual(["b0", "b3"]);
  expect(core.closed.map((buffer) => buffer.content)).toEqual(["b", "c"]);
  expect(onNotice).toHaveBeenLastCalledWith("Closed 2 tabs. Their text is kept.");
});
