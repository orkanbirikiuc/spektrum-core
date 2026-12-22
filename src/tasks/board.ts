import type { Task, TaskChange, TaskView } from "../core";
import { whenShown } from "../whenShown";
import { dayOf, matches, parse, type Terms } from "./query";

// The part of the core the board needs, so tests can stand in for it.
export type TasksApi = {
  tasks: () => Promise<Task[]>;
  addTask: (task: TaskChange) => Promise<Task>;
  changeTask: (id: string, change: TaskChange) => Promise<Task>;
  placeTask: (id: string, beside: string, after: boolean) => Promise<Task>;
  removeTask: (id: string) => Promise<void>;
  restoreTask: (id: string) => Promise<Task>;
  addTaskComment: (task: string, text: string) => Promise<Task>;
  removeTaskComment: (task: string, id: string) => Promise<Task>;
  taskViews: () => Promise<TaskView[]>;
  saveTaskView: (id: string | null, name: string, query: string) => Promise<TaskView>;
  removeTaskView: (id: string) => Promise<void>;
  onTasksChanged: (handler: () => void) => () => void;
};

// The two views that are always there. The owner's come after them.
export const FIXED: readonly Pick<TaskView, "id" | "name" | "query">[] = [
  { id: "all", name: "All", query: "" },
  { id: "today", name: "Today", query: "!today" },
];

export type View = (typeof FIXED)[number];

export type Board = {
  // Undefined until the first read.
  tasks: readonly Task[] | undefined;
  views: readonly View[];
  problem: string | undefined;
};

export type Listed = { open: Task[]; done: Task[]; earlier: number };

const byOrder = (a: Task, b: Task) =>
  a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : a.id < b.id ? -1 : 1;

const isDone = (task: Task) => task.state === "done";

// What a view shows: what is left to do in the owner's order, and under it
// what was done today, the latest first. With `all`, whatever was ever done.
export function listed(tasks: readonly Task[], terms: Terms, today: string, all: boolean): Listed {
  // What was done is no longer held to its day.
  const found = tasks.filter((task) =>
    matches(task, isDone(task) ? { ...terms, day: undefined } : terms),
  );
  const done = found.filter(isDone).sort((a, b) => (b.done_at ?? 0) - (a.done_at ?? 0));
  const shown = all ? done : done.filter((task) => dayOf(new Date(task.done_at ?? 0)) === today);
  return {
    open: found.filter((task) => !isDone(task)).sort(byOrder),
    done: shown,
    earlier: done.length - shown.length,
  };
}

// The tasks as the page holds them. Every change goes to the core first and
// is shown as the core answers it, and can be undone in turn.
export class TaskBoard {
  private readonly api: TasksApi;
  private board: Board = { tasks: undefined, views: FIXED, problem: undefined };
  private readonly listeners = new Set<() => void>();
  private readonly undos: (() => Promise<Task | undefined>)[] = [];
  // One after another, so an answer never overtakes a later change's.
  private operations: Promise<unknown> = Promise.resolve();

  constructor(api: TasksApi) {
    this.api = api;
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly get = () => this.board;

  // Reads everything, and again whenever sync brings something.
  start(): () => void {
    void this.read();
    const { changed, stop } = whenShown(() => void this.read());
    const unlisten = this.api.onTasksChanged(changed);
    return () => {
      unlisten();
      stop();
    };
  }

  read(): Promise<void> {
    return this.run(async () => {
      const [tasks, views] = await Promise.all([this.api.tasks(), this.api.taskViews()]);
      this.set({ tasks, views: [...FIXED, ...views] });
    });
  }

  // Adds what was typed. What the view in front asks for is taken as said, so
  // a task added there is seen there.
  add(text: string, view: Terms, note = ""): Promise<Task | undefined> {
    const said = parse(text, dayOf(new Date()));
    // A "-#tag" is for filters. Here it is a word like any other.
    const title = this.titleOf(text);
    if (!title) return Promise.resolve(undefined);
    return this.run(async () => {
      const task = await this.api.addTask({
        title,
        note: note || null,
        tags: [...new Set([...view.tags, ...said.tags])],
        who: (said.who === undefined ? view.who : said.who) ?? null,
        day: said.day ?? view.day ?? null,
      });
      this.learn(task);
      this.undos.push(async () => {
        await this.api.removeTask(task.id);
        this.forget(task.id);
        return undefined;
      });
      return task;
    });
  }

  // Takes one line of the language as all of what a task's row says. A line
  // with no title leaves the title.
  rewrite(task: Task, text: string, note: string): Promise<Task | undefined> {
    const { tags, who, day } = parse(text, dayOf(new Date()));
    return this.change(task.id, {
      title: this.titleOf(text) || task.title,
      tags,
      who: who ?? null,
      day: day ?? null,
      note: note || null,
    });
  }

  change(id: string, wanted: TaskChange): Promise<Task | undefined> {
    return this.run(async () => {
      const before = this.find(id);
      if (!before) return undefined;
      const same = (key: keyof TaskChange) =>
        JSON.stringify(wanted[key] ?? null) === JSON.stringify(before[key] || null);
      const keys = (Object.keys(wanted) as (keyof TaskChange)[]).filter((key) => !same(key));
      if (keys.length === 0) return before;
      const change = Object.fromEntries(keys.map((key) => [key, wanted[key]])) as TaskChange;
      const back = Object.fromEntries(keys.map((key) => [key, before[key]])) as TaskChange;
      if (keys.includes("state")) back.done_at = before.done_at;
      const task = await this.api.changeTask(id, change);
      this.learn(task);
      this.undos.push(async () => this.learn(await this.api.changeTask(id, back)));
      return task;
    });
  }

  place(id: string, beside: string, after: boolean): Promise<Task | undefined> {
    return this.run(async () => {
      const rank = this.find(id)?.rank;
      const task = this.learn(await this.api.placeTask(id, beside, after));
      this.undos.push(async () => this.learn(await this.api.changeTask(id, { rank })));
      return task;
    });
  }

  comment(id: string, text: string): Promise<Task | undefined> {
    if (!text.trim()) return Promise.resolve(undefined);
    return this.run(async () => {
      const known = new Set(this.find(id)?.comments.map((comment) => comment.id));
      const task = this.learn(await this.api.addTaskComment(id, text));
      const added = task.comments.find((comment) => !known.has(comment.id) && comment.by === null);
      if (added) {
        this.undos.push(async () => this.learn(await this.api.removeTaskComment(id, added.id)));
      }
      return task;
    });
  }

  remove(id: string): Promise<void> {
    return this.run(async () => {
      await this.api.removeTask(id);
      this.forget(id);
      this.undos.push(async () => this.learn(await this.api.restoreTask(id)));
    }) as Promise<void>;
  }

  // Takes back the last change made here, and answers with the task it was of.
  undo(): Promise<Task | undefined> {
    return this.run(async () => this.undos.pop()?.());
  }

  // One line names a view and says what it shows: "Day job #work". With no
  // word of its own it is named after what it shows.
  saveView(id: string | null, text: string): Promise<TaskView | undefined> {
    const parts = text.split(/\s+/).filter(Boolean);
    const query = parts.filter((part) => /^-?[#@!]/.test(part)).join(" ");
    const words = parts.filter((part) => !/^-?[#@!]/.test(part)).join(" ");
    const name = words || query;
    if (!name) return Promise.resolve(undefined);
    return this.run(async () => {
      const view = await this.api.saveTaskView(id, name, query);
      const views = [...this.board.views];
      const at = views.findIndex((each) => each.id === view.id);
      views.splice(at === -1 ? views.length : at, at === -1 ? 0 : 1, view);
      this.set({ views });
      return view;
    });
  }

  removeView(id: string): Promise<void> {
    return this.run(async () => {
      await this.api.removeTaskView(id);
      this.set({ views: this.board.views.filter((view) => view.id !== id) });
    }) as Promise<void>;
  }

  private titleOf(text: string): string {
    const today = dayOf(new Date());
    return text
      .split(/\s+/)
      .filter((word) => word && (word.startsWith("-") || parse(word, today).words.length > 0))
      .join(" ");
  }

  private find(id: string): Task | undefined {
    return this.board.tasks?.find((task) => task.id === id);
  }

  private learn(task: Task): Task {
    this.set({ tasks: [...(this.board.tasks ?? []).filter((each) => each.id !== task.id), task] });
    return task;
  }

  private forget(id: string): void {
    this.set({ tasks: this.board.tasks?.filter((task) => task.id !== id) });
  }

  private set(change: Partial<Board>): void {
    this.board = { ...this.board, ...change };
    for (const listener of this.listeners) listener();
  }

  private run<T>(operation: () => Promise<T>): Promise<T | undefined> {
    const done = this.operations.then(operation).then(
      (result) => {
        if (this.board.problem) this.set({ problem: undefined });
        return result;
      },
      (error: unknown) => {
        this.set({ problem: String(error) });
        return undefined;
      },
    );
    this.operations = done;
    return done;
  }
}
