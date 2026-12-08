import { EditorState, type Text } from "@codemirror/state";
import { EditorView, type ViewUpdate } from "@codemirror/view";
import type { Buffer, Closed, Session } from "./core";
import { type Autosave, createAutosave } from "./editor/autosave";
import { editorExtensions } from "./editor/extensions";
import { parseView, readView, scrollTo, type ViewState } from "./editor/viewState";
import { type Entry, fold, matchTab, titleFrom } from "./tabSearch";

export type TabInfo = { id: string; title: string };
export type Tabs = { tabs: readonly TabInfo[]; activeId: string };

// The part of the core the workspace needs, so tests can stand in for it.
export type Backend = {
  saveBuffer: (id: string, content: string) => Promise<void>;
  createBuffer: () => Promise<Buffer>;
  closeBuffer: (id: string) => Promise<Buffer | null>;
  reopenBuffer: (id?: string) => Promise<Buffer | null>;
  closedBuffers: (query: string) => Promise<Closed[]>;
  saveView: (id: string, view: string) => Promise<void>;
  setActive: (id: string) => Promise<void>;
};

type Hooks = {
  onDismiss: () => void;
  // The keyboard asked for the list of every tab, or for the settings.
  onSwitcher: () => void;
  onSettings: () => void;
  // Puts text on the clipboard.
  onCopy: (text: string) => Promise<void>;
  // The keyboard asked for larger or smaller text, or with no step the default size.
  onTextSize: (step: number) => void;
  // A message while something is wrong, undefined once it is right again.
  onProblem: (message: string | undefined) => void;
};

type Tab = {
  id: string;
  title: string;
  // Text, selection and undo history. Current for every tab but the active
  // one, whose state lives in the view until it is stashed.
  state: EditorState;
  // Cursor and scroll as last seen: restored from the core, or stashed.
  view?: ViewState;
};

export function titleOf(doc: Text): string {
  return titleFrom(doc.iterLines());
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
  private readonly viewSave: Autosave;
  private readonly extensions;
  // Tab operations wait for the core, so they run one after another.
  private operations: Promise<void> = Promise.resolve();
  private remembered: Promise<void> = Promise.resolve();

  constructor(backend: Backend, session: Session, hooks: Hooks) {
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
        switchTab: hooks.onSwitcher,
        openSettings: hooks.onSettings,
        copyAndDismiss: (text) => this.copyAndDismiss(text),
        textSize: hooks.onTextSize,
      }),
      EditorView.updateListener.of((update) => this.onUpdate(update)),
    ];
    this.autosave = createAutosave({
      read: (id) => this.docOf(id)?.toString(),
      write: backend.saveBuffer,
      onResult: (error) => hooks.onProblem(error === undefined ? undefined : `Not saved: ${error}`),
    });
    // Losing a cursor position is not worth a warning in the title bar.
    this.viewSave = createAutosave({
      read: (id) => this.viewOf(id),
      write: backend.saveView,
      onResult: (error) => {
        if (error !== undefined) console.error("view not saved", error);
      },
    });
    this.tabs = session.buffers.map((buffer) => this.toTab(buffer));
    const front = this.tabs.find((tab) => tab.id === session.active) ?? this.tabs[0];
    if (!front) throw new Error("the core returned no open buffer");
    this.activeId = front.id;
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
    const save = () => {
      void this.autosave.flush();
      void this.viewSave.flush();
    };
    const scrolled = () => this.viewSave.markDirty(this.activeId);
    window.addEventListener("focus", focus);
    window.addEventListener("blur", save);
    view.scrollDOM.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", save);
      view.scrollDOM.removeEventListener("scroll", scrolled);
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
      await this.viewSave.flush();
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

  // The most recently closed tab where it was, or the one named, as the last tab.
  reopenTab(id?: string): Promise<void> {
    return this.run("Could not reopen the tab", async () => {
      const buffer = await this.backend.reopenBuffer(id);
      if (!buffer) return;
      this.stash();
      this.tabs.splice(buffer.position, 0, this.toTab(buffer));
      this.show(buffer.id);
    });
  }

  focus(): void {
    this.view?.focus();
  }

  // The font or its size changed under the editor, which lays its lines out again.
  remeasure(): void {
    this.view?.requestMeasure();
  }

  // The window goes only once the text is on the clipboard, so a copy that
  // failed is not mistaken for one that worked.
  private copyAndDismiss(text: string): void {
    this.hooks.onCopy(text).then(
      () => this.hooks.onDismiss(),
      (error) => this.hooks.onProblem(`Not copied: ${error}`),
    );
  }

  // Every tab the switcher can offer for a query: the open ones in strip
  // order from what the editor holds now, then the closed ones from the core.
  findOpen(query: string): Entry[] {
    return this.tabs.flatMap((tab) => {
      const doc = this.docOf(tab.id);
      const entry = matchTab(
        { id: tab.id, title: tab.title, lines: () => doc?.iterLines() ?? [] },
        query,
      );
      return entry ? [entry] : [];
    });
  }

  async findClosed(query: string): Promise<Entry[]> {
    const closed = await this.backend.closedBuffers(query);
    const needle = fold(query.trim());
    return closed.map(({ id, head, excerpt, closed_at }) => {
      const title = titleFrom(head.split("\n"));
      // A match the title already shows needs no line under it.
      const shown = excerpt !== null && !fold(title).includes(needle);
      return { id, title, closedAt: closed_at, ...(shown ? { excerpt } : {}) };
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
    if (update.selectionSet || update.docChanged) this.viewSave.markDirty(this.activeId);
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
    tab.view = readView(this.view);
  }

  private show(id: string): void {
    this.activeId = id;
    this.view?.setState(this.active().state);
    this.restoreScroll();
    this.view?.focus();
    this.publish();
    // One at a time, so the last tab shown is the last one written.
    this.remembered = this.remembered
      .then(() => this.backend.setActive(id))
      .catch((error) => console.error("active tab not saved", error));
  }

  private restoreScroll(): void {
    const view = this.active().view;
    if (view) this.view?.dispatch({ effects: scrollTo(view) });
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

  private viewOf(id: string): string | undefined {
    const view =
      id === this.activeId && this.view
        ? readView(this.view)
        : this.tabs.find((tab) => tab.id === id)?.view;
    return view && JSON.stringify(view);
  }

  private toTab(buffer: Buffer): Tab {
    const text = EditorState.create({ doc: buffer.content, extensions: this.extensions });
    const view = parseView(buffer.view, text.doc.length);
    const state = view
      ? text.update({ selection: { anchor: view.anchor, head: view.head } }).state
      : text;
    return { id: buffer.id, title: titleOf(state.doc), state, view };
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
