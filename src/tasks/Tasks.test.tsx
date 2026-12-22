import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import type { Task, TaskChange, TaskView } from "../core";
import { TaskBoard, type TasksApi } from "./board";
import { dayOf } from "./query";
import { Tasks, type TasksCall } from "./Tasks";

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = () => {};
});

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

const TODAY = dayOf(new Date());

// A stand-in for the core that keeps tasks the way the store does.
function fakeCore() {
  const tasks = new Map<string, Task>();
  const removed = new Map<string, Task>();
  const views: TaskView[] = [];
  let made = 0;
  let changed = () => {};
  const held = (id: string) => {
    const task = tasks.get(id);
    if (!task) throw new Error(`no task with id ${id}`);
    return task;
  };
  const api: TasksApi = {
    tasks: async () => [...tasks.values()],
    addTask: async (task) => {
      made += 1;
      const blank = {
        tags: [],
        who: null,
        by: null,
        state: "open",
        day: null,
        done_at: null,
        comments: [],
      };
      const rank = String.fromCharCode(97 + made);
      const id = `t${made}`;
      const added = {
        ...blank,
        title: "",
        ...task,
        note: task.note ?? "",
        id,
        rank,
        created_at: made,
      };
      tasks.set(id, added);
      return added;
    },
    changeTask: async (id, change: TaskChange) => {
      const state = change.state ?? held(id).state;
      const done_at = state === "done" ? (change.done_at ?? Date.now()) : null;
      const next = { ...held(id), ...change, note: change.note ?? held(id).note, done_at };
      if ("note" in change) next.note = change.note ?? "";
      tasks.set(id, next);
      return next;
    },
    placeTask: async (id, beside, after) => {
      const next = { ...held(id), rank: `${held(beside).rank}${after ? "z" : ""}` };
      if (!after) next.rank = `${String.fromCharCode(held(beside).rank.charCodeAt(0) - 1)}z`;
      tasks.set(id, next);
      return next;
    },
    removeTask: async (id) => {
      removed.set(id, held(id));
      tasks.delete(id);
    },
    restoreTask: async (id) => {
      const task = removed.get(id);
      if (!task) throw new Error("not removed");
      tasks.set(id, task);
      return task;
    },
    addTaskComment: async (id, text) => {
      const task = held(id);
      const comment = { id: `c${task.comments.length}`, by: null, text, created_at: 0 };
      const next = { ...task, comments: [...task.comments, comment] };
      tasks.set(id, next);
      return next;
    },
    removeTaskComment: async (id, comment) => {
      const task = held(id);
      const next = { ...task, comments: task.comments.filter((each) => each.id !== comment) };
      tasks.set(id, next);
      return next;
    },
    taskViews: async () => views,
    saveTaskView: async (id, name, query) => {
      const view = { id: id ?? `v${views.length + 1}`, name, query, rank: "a" };
      views.push(view);
      return view;
    },
    removeTaskView: async () => {},
    onTasksChanged: (handler) => {
      changed = handler;
      return () => {};
    },
  };
  return { api, tasks, views, sync: () => changed() };
}

async function open(titles: string[] = [], call: TasksCall = { n: 1 }) {
  const core = fakeCore();
  for (const title of titles) await core.api.addTask({ title });
  const board = new TaskBoard(core.api);
  const section = createRef<HTMLElement>();
  const spies = { onLeave: vi.fn(), onPanel: vi.fn(), onInsert: vi.fn(), onNotice: vi.fn() };
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  let view = "all";
  const render = () =>
    root?.render(
      <Tasks
        board={board}
        panel="side"
        view={view}
        onView={(id) => {
          view = id;
          render();
        }}
        call={call}
        root={section}
        {...spies}
      />,
    );
  await act(async () => {
    render();
    board.start();
  });
  const press = (key: string, init: KeyboardEventInit = {}) =>
    act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }),
      );
    });
  const type = (text: string) =>
    act(async () => {
      const field = document.activeElement as HTMLInputElement;
      const kind = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
      Object.getOwnPropertyDescriptor(kind.prototype, "value")?.set?.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const rows = () => [...host.querySelectorAll(".task-title")].map((row) => row.textContent);
  const selected = () => host.querySelector("[data-selected] .task-title")?.textContent;
  const stored = (title: string) => [...core.tasks.values()].find((task) => task.title === title);
  return { ...spies, core, host, section, press, type, rows, selected, stored };
}

test("N adds one task after another, and Escape goes back to the list", async () => {
  const { press, type, rows, stored, section } = await open();
  expect(document.activeElement).toBe(section.current);

  await press("n");
  await type("Fix the login #work @claude !today");
  await press("Enter");
  await type("Second");
  await press("Enter");
  await press("Escape");

  expect(rows()).toEqual(["Fix the login", "Second"]);
  expect(stored("Fix the login")).toMatchObject({ tags: ["work"], who: "claude", day: TODAY });
  expect(document.activeElement).toBe(section.current);
});

test("a view is made in one line, and a task added in it is in it", async () => {
  const { press, type, rows, host, stored } = await open(["Elsewhere"]);

  await press("v");
  await type("Day job #work");
  await press("Enter");
  expect(host.querySelector("[aria-pressed=true]")?.textContent).toBe("Day job");
  expect(rows()).toEqual([]);

  await press("n");
  await type("Review");
  await press("Enter");
  expect(rows()).toEqual(["Review"]);
  expect(stored("Review")?.tags).toEqual(["work"]);

  await press("Escape");
  await press("1");
  expect(rows()).toEqual(["Elsewhere", "Review"]);
});

test("Space finishes a task and goes to the next, and undo takes it back", async () => {
  const { press, rows, selected, stored } = await open(["one", "two", "three"]);

  await press("ArrowDown");
  await press(" ");
  expect(rows()).toEqual(["one", "three", "two"]);
  expect(selected()).toBe("three");
  expect(stored("two")?.done_at).not.toBeNull();

  await press("z", { ctrlKey: true });
  expect(rows()).toEqual(["one", "two", "three"]);
  expect(selected()).toBe("two");
});

test("S starts, T means it for today, and a second press takes each back", async () => {
  const { press, stored } = await open(["one"]);
  await press("s");
  await press("t");
  expect(stored("one")).toMatchObject({ state: "doing", day: TODAY });
  await press("s");
  await press("t");
  expect(stored("one")).toMatchObject({ state: "open", day: null });
});

test("Alt and an arrow move a task, and Backspace removes one that undo brings back", async () => {
  const { press, rows } = await open(["one", "two", "three"]);
  await press("ArrowDown", { altKey: true });
  expect(rows()).toEqual(["two", "one", "three"]);
  await press("z", { ctrlKey: true });
  expect(rows()).toEqual(["one", "two", "three"]);

  await press("Backspace");
  expect(rows()).toEqual(["two", "three"]);
  await press("z", { ctrlKey: true });
  expect(rows()).toEqual(["one", "two", "three"]);
});

test("editing takes the whole line and the note, and leaving by any way saves", async () => {
  const { press, type, stored, host } = await open(["one"]);
  await press("Enter");
  await type("One again #home");
  await press("Escape");
  expect(stored("One again")?.tags).toEqual(["home"]);

  await press("e");
  await act(async () => (host.querySelector("textarea") as HTMLElement).focus());
  await type("a note");
  await act(async () => (document.activeElement as HTMLElement).blur());
  expect(stored("One again")?.note).toBe("a note");
});

test("a filter narrows the list, and Escape in the list clears it before it leaves", async () => {
  const { press, type, rows, onLeave } = await open(["alpha", "beta"]);
  await press("/");
  await type("bet");
  expect(rows()).toEqual(["beta"]);
  await press("Enter");
  await press("Escape");
  expect(rows()).toEqual(["alpha", "beta"]);
  expect(onLeave).not.toHaveBeenCalled();
  await press("Escape");
  expect(onLeave).toHaveBeenCalledOnce();
});

test("a selection of several lines becomes a title and a note", async () => {
  const capture = { title: "First line", note: "First line\nand more" };
  const { press, stored } = await open([], { n: 1, capture });
  await press("Enter");
  expect(stored("First line")?.note).toBe("First line\nand more");
});

test("a task that could not be added is still in the field", async () => {
  const { core, press, type, host } = await open();
  core.api.addTask = async () => {
    throw "the disk is full";
  };
  await press("n");
  await type("Do not lose me");
  await press("Enter");
  expect((document.activeElement as HTMLInputElement).value).toBe("Do not lose me");
  expect(host.textContent).toContain("the disk is full");
});

test("I puts a task into the text, and what sync brings is shown", async () => {
  const { core, press, onInsert, rows } = await open(["one"]);
  await press("i");
  expect(onInsert).toHaveBeenCalledExactlyOnceWith("one");
  await core.api.addTask({ title: "from the PC" });
  await act(async () => core.sync());
  expect(rows()).toEqual(["one", "from the PC"]);
});

test("C comments once, beside what an agent said, and undo takes the comment back", async () => {
  const { core, press, type, host, stored, section } = await open(["one"]);
  const said = { id: "a1", by: "claude", text: "Which branch?", created_at: 0 };
  core.tasks.set("t1", { ...(core.tasks.get("t1") as Task), comments: [said] });
  await act(async () => core.sync());

  await press("c");
  await type("The main one");
  await press("Enter");
  const comments = () =>
    [...host.querySelectorAll(".task-comment")].map((each) => each.textContent);
  expect(comments()).toEqual(["@claude Which branch?", "You The main one"]);
  expect(document.activeElement).toBe(section.current);

  await press("z", { ctrlKey: true });
  expect(stored("one")?.comments).toEqual([said]);
});
