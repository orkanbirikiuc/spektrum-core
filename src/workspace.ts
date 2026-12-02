import { EditorState, type StateEffect, type Text } from "@codemirror/state";
import { EditorView, type ViewUpdate } from "@codemirror/view";
import type { Buffer } from "./core";
import { type Autosave, createAutosave } from "./editor/autosave";
import { editorExtensions } from "./editor/extensions";

export type TabInfo = { id: string; title: string };
export type Tabs = { tabs: readonly TabInfo[]; activeId: string };

// The part of the core the workspace needs, so tests can stand in for it.
export type Backend = {
  saveBuffer: (id: string, content: string) => Promise<void>;
  createBuffer: () => Promise<Buffer>;
  closeBuffer: (id: string) => Promise<Buffer | null>;
  reopenBuffer: () => Promise<Buffer | null>;
};

type Hooks = {
  onDismiss: () => void;
  // A message while something is wrong, undefined once it is right again.
  onProblem: (message: string | undefined) => void;
};

type Tab = {
  id: string;
  title: string;
  // Text, selection and undo history. Current for every tab but the active
  // one, whose state lives in the view until it is stashed.
  state: EditorState;
  scroll?: StateEffect<unknown>;
};

// The first line with text, without Markdown heading marks.
export function titleOf(doc: Text): string {
  const last = Math.min(doc.lines, 100);
  for (let number = 1; number <= last; number++) {
    const text = doc.line(number).text.trim();
    if (text) return text.replace(/^#{1,6}\s+/, "").slice(0, 80);
  }
  return "";
}

// The open tabs and the one editor view that shows the active tab.
export class Workspace {
  private readonly backend: Backend;
  private readonly hooks: Hooks;
  private tabs: Tab[];
  private activeId: string;
  private view: EditorView | undefined;
  private current: Tabs;
  private readonly listeners = new Set<() => void>();
  private readonly autosave: Autosave;
  private readonly extensions;
  // Tab operations wait for the core, so they run one after another.
  private operations: Promise<void> = Promise.resolve();

  constructor(backend: Backend, buffers: Buffer[], hooks: Hooks) {
    this.backend = backend;
    this.hooks = hooks;
    this.extensions = [
      editorExtensions({
        dismiss: hooks.onDismiss,
        newTab: () => this.newTab(),
        closeTab: () => this.closeTab(),
        reopenTab: () => this.reopenTab(),
        nextTab: () => this.step(1),
        previousTab: () => this.step(-1),
        goToTab: (index) => this.goTo(index),
      }),
      EditorView.updateListener.of((update) => this.onUpdate(update)),
    ];
    this.autosave = createAutosave({
      read: (id) => this.docOf(id)?.toString(),
      write: backend.saveBuffer,
      onResult: (error) => hooks.onProblem(error === undefined ? undefined : `Not saved: ${error}`),
    });
    this.tabs = buffers.map((buffer) => this.toTab(buffer));
    const first = this.tabs[0];
    if (!first) throw new Error("the core returned no open buffer");
    this.activeId = first.id;
    this.current = this.snapshot();
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getTabs = () => this.current;

  // Puts the editor into `parent`. Returns the way to take it out again.
  mount(parent: HTMLElement): () => void {
    const view = new EditorView({ parent, state: this.active().state });
    this.view = view;
    this.restoreScroll();
    view.focus();

    const focus = () => view.focus();
    const save = () => void this.autosave.flush();
    window.addEventListener("focus", focus);
    window.addEventListener("blur", save);
    return () => {
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", save);
      this.stash();
      save();
      view.destroy();
      this.view = undefined;
    };
  }

  activate(id: string): void {
    if (id === this.activeId || !this.tabs.some((tab) => tab.id === id)) return;
    this.stash();
    this.show(id);
  }

  newTab(): Promise<void> {
    return this.run("Could not open a new tab", async () => {
      const buffer = await this.backend.createBuffer();
      this.stash();
      this.tabs.push(this.toTab(buffer));
      this.show(buffer.id);
    });
  }

  closeTab(id: string = this.activeId): Promise<void> {
    return this.run("Could not close the tab", async () => {
      const index = this.tabs.findIndex((tab) => tab.id === id);
      if (index === -1) return;
      // The core decides from the saved text whether there is anything to keep.
      await this.autosave.flush();
      const replacement = await this.backend.closeBuffer(id);

      this.tabs.splice(index, 1);
      if (replacement) this.tabs.push(this.toTab(replacement));
      if (id === this.activeId) {
        const neighbour = this.tabs[Math.min(index, this.tabs.length - 1)];
        if (neighbour) this.show(neighbour.id);
      } else {
        this.publish();
      }
    });
  }

  reopenTab(): Promise<void> {
    return this.run("Could not reopen the tab", async () => {
      const buffer = await this.backend.reopenBuffer();
      if (!buffer) return;
      this.stash();
      this.tabs.splice(buffer.position, 0, this.toTab(buffer));
      this.show(buffer.id);
    });
  }

  private step(by: number): void {
    const index = this.tabs.findIndex((tab) => tab.id === this.activeId);
    this.goTo((index + by + this.tabs.length) % this.tabs.length);
  }

  private goTo(index: number): void {
    const tab = this.tabs[Math.min(index, this.tabs.length - 1)];
    if (tab) this.activate(tab.id);
  }

  private run(failure: string, operation: () => Promise<void>): Promise<void> {
    this.operations = this.operations
      .then(operation)
      .catch((error) => this.hooks.onProblem(`${failure}: ${error}`));
    return this.operations;
  }

  private onUpdate(update: ViewUpdate): void {
    if (!update.docChanged) return;
    this.autosave.markDirty(this.activeId);
    const tab = this.active();
    const title = titleOf(update.state.doc);
    if (title !== tab.title) {
      tab.title = title;
      this.publish();
    }
  }

  // Keeps what the view holds for the active tab before the view moves on.
  private stash(): void {
    if (!this.view) return;
    const tab = this.active();
    tab.state = this.view.state;
    tab.scroll = this.view.scrollSnapshot();
  }

  private show(id: string): void {
    this.activeId = id;
    this.view?.setState(this.active().state);
    this.restoreScroll();
    this.view?.focus();
    this.publish();
  }

  private restoreScroll(): void {
    const scroll = this.active().scroll;
    if (scroll) this.view?.dispatch({ effects: scroll });
  }

  private active(): Tab {
    const tab = this.tabs.find((candidate) => candidate.id === this.activeId);
    if (!tab) throw new Error("the active tab is not among the open tabs");
    return tab;
  }

  private docOf(id: string): Text | undefined {
    if (id === this.activeId && this.view) return this.view.state.doc;
    return this.tabs.find((tab) => tab.id === id)?.state.doc;
  }

  private toTab(buffer: Buffer): Tab {
    const state = EditorState.create({ doc: buffer.content, extensions: this.extensions });
    return { id: buffer.id, title: titleOf(state.doc), state };
  }

  private snapshot(): Tabs {
    return {
      tabs: this.tabs.map(({ id, title }) => ({ id, title })),
      activeId: this.activeId,
    };
  }

  private publish(): void {
    this.current = this.snapshot();
    for (const listener of this.listeners) listener();
  }
}
