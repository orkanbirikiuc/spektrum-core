import { EditorState, Text } from "@codemirror/state";
import { EditorView, type ViewUpdate } from "@codemirror/view";
import type { Buffer, Closed, Item, Kept, Session } from "./core";
import { type Autosave, createAutosave } from "./editor/autosave";
import { editorExtensions } from "./editor/extensions";
import { parseSeen, parseView, readView, scrollTo, type ViewState } from "./editor/viewState";
import { type Entry, fold, matchTab, titleFrom } from "./tabSearch";

// How a working copy stands to its kept text: the same, changed here, or
// changed here while the library went on to a later text.
export type CopyState = "kept" | "edited" | "behind";
export type TabItem = Pick<Item, "id" | "name" | "group" | "color"> & { state: CopyState };
// A tab that is a working copy shows its item's name and carries `item`.
export type TabInfo = { id: string; title: string; item?: TabItem };
// `shown` names the tabs the strip has room for, in its order. The keys that
// step through the tabs or go to one by its place go by it.
export type Tabs = { tabs: readonly TabInfo[]; activeId: string; shown: readonly string[] };

// What keeping needs from the owner first: a name for a new text, or a choice
// when the library holds a later text than the copy was taken from. `tab` is
// the tab that becomes a working copy, null when only a selection is kept.
export type KeepAsk =
  | { kind: "name"; text: string; suggested: string; group: string | null; tab: string | null }
  | { kind: "moved"; text: string; tab: string; item: Item };

// The part of the core the workspace needs, so tests can stand in for it.
export type Backend = {
  saveBuffer: (id: string, content: string) => Promise<void>;
  createBuffer: () => Promise<Buffer>;
  closeBuffer: (id: string) => Promise<Buffer | null>;
  reopenBuffer: (id?: string) => Promise<Buffer | null>;
  closedBuffers: (query: string) => Promise<Closed[]>;
  saveView: (id: string, view: string) => Promise<void>;
  setActive: (id: string) => Promise<void>;
  item: (id: string) => Promise<Item | null>;
  keepNew: (
    name: string,
    content: string,
    group: string | null,
    buffer: string | null,
  ) => Promise<Item>;
  keep: (id: string, content: string, base: number, buffer: string | null) => Promise<Kept>;
  describeItem: (
    id: string,
    name: string,
    group: string | null,
    color: string | null,
  ) => Promise<Item>;
  removeItem: (id: string) => Promise<void>;
  openItem: (id: string) => Promise<Buffer>;
  rebaseCopy: (buffer: string, revision: number) => Promise<void>;
  itemUsed: (id: string) => Promise<void>;
};

type Hooks = {
  onDismiss: () => void;
  // A tab was asked for, so the text must be in sight.
  onText: () => void;
  // Keeping waits for a name or a choice.
  onKeep: (ask: KeepAsk) => void;
  // A word on what was just done, to show for a moment.
  onNotice: (message: string) => void;
  // Puts text on the clipboard.
  onCopy: (text: string) => Promise<void>;
  // A message while something is wrong, undefined once it is right again.
  onProblem: (message: string | undefined) => void;
};

type Tab = {
  id: string;
  // The first line of the text. A working copy shows its item's name instead.
  title: string;
  // Text, selection and undo history. Current for every tab but the active
  // one, whose state lives in the view until it is stashed.
  state: EditorState;
  // Cursor and scroll as last seen: restored from the core, or stashed.
  view?: ViewState;
  // When it was last in front, for the tabs a short strip shows.
  seen: number;
  // Set on a working copy: its item, and the revision the copy was taken from.
  link?: { itemId: string; base: number };
  copy?: CopyState;
};

export function titleOf(doc: Text): string {
  return titleFrom(doc.iterLines());
}

// The open tabs and the one editor view that shows the active tab.
export class Workspace {
  private readonly backend: Backend;
  private readonly hooks: Hooks;
  private tabs: Tab[] = [];
  // The kept texts that tabs are working copies of, as the library holds them.
  private readonly items = new Map<string, { item: Item; text: Text }>();
  private activeId: string;
  private view: EditorView | undefined;
  private room: number | undefined;
  // Set while something stands in front of the text and has the keyboard.
  elsewhere: (() => void) | undefined;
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
      editorExtensions(hooks.onDismiss),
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
    this.see(front);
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

    const focus = () => this.focus();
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
    this.hooks.onText();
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
      const shown = this.shown();
      const replacement = await this.backend.closeBuffer(id);

      this.tabs.splice(index, 1);
      if (replacement) this.tabs.push(this.toTab(replacement));
      if (id === this.activeId) {
        // The next tab in sight comes to the front, or the one before it.
        const at = shown.findIndex((tab) => tab.id === id);
        const beside = shown[at + 1] ?? shown[at - 1];
        const neighbour = beside ?? this.tabs[Math.min(index, this.tabs.length - 1)];
        if (neighbour) this.show(neighbour.id);
      } else {
        this.publish();
      }
    });
  }

  // How many tabs the strip has room for, undefined for all of them.
  setRoom(room: number | undefined): void {
    if (room === this.room) return;
    this.room = room;
    this.publish();
  }

  // Closes every tab the strip has no room for. Their text stays, as with any close.
  closeHidden(): Promise<void> {
    return this.run("Could not close the tabs", async () => {
      const shown = new Set(this.shown().map((tab) => tab.id));
      const hidden = this.tabs.filter((tab) => !shown.has(tab.id));
      await this.autosave.flush();
      await this.viewSave.flush();
      let closed = 0;
      try {
        for (const tab of hidden) {
          await this.backend.closeBuffer(tab.id);
          this.tabs.splice(this.tabs.indexOf(tab), 1);
          closed += 1;
        }
      } finally {
        this.publish();
      }
      if (closed > 0) {
        this.hooks.onNotice(
          `Closed ${closed} ${closed === 1 ? "tab" : "tabs"}. Their text is kept.`,
        );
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
    if (this.elsewhere) this.elsewhere();
    else this.view?.focus();
  }

  // Text from outside the library, where the cursor is.
  insertText(text: string): void {
    this.hooks.onText();
    this.insert(text);
    this.view?.focus();
  }

  // What is selected, or nothing.
  selection(): string {
    const { state } = this.view ?? this.active();
    const { from, to } = state.selection.main;
    return state.sliceDoc(from, to);
  }

  // A kept text goes into the tab in front, where the cursor is. With `stay`
  // a blank line follows it, ready for the next one.
  insertItem(id: string, stay = false): Promise<void> {
    return this.run("Could not insert the text", async () => {
      const item = await this.fetch(id);
      this.insert(stay ? `${item.content.replace(/\s+$/, "")}\n\n` : item.content);
      this.used(id);
    });
  }

  // The window goes once the kept text is on the clipboard.
  copyItem(id: string): Promise<void> {
    return this.run("Not copied", async () => {
      const item = await this.fetch(id);
      await this.hooks.onCopy(item.content);
      this.used(id);
      this.hooks.onDismiss();
    });
  }

  // Shows the working copy of a kept text, as the last tab if none is open.
  openItem(id: string): Promise<void> {
    return this.run("Could not open the text", async () => {
      const buffer = await this.backend.openItem(id);
      this.used(id);
      if (this.tabs.some((tab) => tab.id === buffer.id)) {
        this.activate(buffer.id);
        return;
      }
      this.stash();
      this.tabs.push(this.toTab(buffer));
      this.show(buffer.id);
    });
  }

  // Mod+S. Selected text is kept as a new text, and with nothing selected
  // the tab is kept.
  keep(): void {
    const view = this.view;
    if (!view) return;
    const { from, to, empty } = view.state.selection.main;
    if (empty) {
      this.keepTab();
      return;
    }
    const text = view.state.sliceDoc(from, to);
    if (!text.trim()) return;
    const suggested = titleFrom(text.split("\n"));
    this.hooks.onKeep({ kind: "name", text, suggested, group: null, tab: null });
  }

  // A working copy goes back into its item. Any other tab is kept whole
  // under a name and becomes a working copy.
  keepTab(): void {
    const tab = this.active();
    const text = this.docOf(tab.id)?.toString() ?? "";
    const kept = tab.link && this.items.get(tab.link.itemId)?.item;
    if (!kept) {
      if (!text.trim()) return;
      this.hooks.onKeep({ kind: "name", text, suggested: tab.title, group: null, tab: tab.id });
    } else if (tab.copy === "edited") {
      void this.keepChanges(tab.id);
    } else if (tab.copy === "behind") {
      this.hooks.onKeep({ kind: "moved", text, tab: tab.id, item: kept });
    } else {
      this.hooks.onNotice(`“${kept.name}” is already kept`);
    }
  }

  // Keeps `text` under a name. The tab named with it becomes a working copy.
  keepNew(name: string, group: string | null, text: string, tabId: string | null): Promise<void> {
    return this.run("Not kept", async () => {
      const item = await this.backend.keepNew(name, text, group, tabId);
      const tab = this.tabs.find((candidate) => candidate.id === tabId);
      if (tab) tab.link = { itemId: item.id, base: item.revision };
      this.learn(item);
      this.publish();
      this.hooks.onNotice(`Kept as “${item.name}”`);
    });
  }

  // Puts a working copy's text into its item. With `replace`, also over a
  // later text than the copy was taken from.
  keepChanges(tabId: string, replace = false): Promise<void> {
    return this.run("Not kept", async () => {
      const tab = this.tabs.find((candidate) => candidate.id === tabId);
      const kept = tab?.link && this.items.get(tab.link.itemId)?.item;
      const text = this.docOf(tabId)?.toString();
      if (!tab?.link || !kept || text === undefined) return;
      const base = replace ? kept.revision : tab.link.base;
      const { outcome, item } = await this.backend.keep(kept.id, text, base, tabId);
      if (outcome === "done") tab.link.base = item.revision;
      this.learn(item);
      this.publish();
      if (outcome === "done") this.hooks.onNotice(`Kept “${item.name}”`);
      else this.hooks.onKeep({ kind: "moved", text, tab: tabId, item });
    });
  }

  // Gives the working copy in front the text the library holds. Undo brings
  // back what it held.
  takeKept(): void {
    const tab = this.active();
    const kept = tab.link && this.items.get(tab.link.itemId);
    if (!this.view || !kept) return;
    this.view.dispatch({
      changes: { from: 0, to: this.view.state.doc.length, insert: kept.text },
      userEvent: "input",
    });
  }

  describeItem(id: string, change: Partial<Pick<Item, "name" | "group" | "color">>): Promise<void> {
    return this.run("Not changed", async () => {
      const kept = this.items.get(id)?.item;
      if (!kept) return;
      const { name, group, color } = { ...kept, ...change };
      this.learn(await this.backend.describeItem(id, name, group, color));
      this.publish();
    });
  }

  // Sync changed the library. Every kept text a tab is a working copy of is
  // read again, and a copy whose text left the library becomes a plain tab.
  refreshItems(): Promise<void> {
    return this.run("Could not read the library", async () => {
      for (const id of [...this.items.keys()]) {
        const item = await this.backend.item(id);
        if (item) this.learn(item);
        else this.forget(id);
      }
      this.publish();
    });
  }

  // Takes a kept text out of the library. Its working copies stay, as ordinary tabs.
  removeItem(id: string): Promise<void> {
    return this.run("Not removed", async () => {
      await this.backend.removeItem(id);
      this.forget(id);
      this.publish();
      this.hooks.onNotice("Removed from the library. The text stays in this tab.");
    });
  }

  // The font or its size changed under the editor, which lays its lines out again.
  remeasure(): void {
    this.view?.requestMeasure();
  }

  // Copies the selection, or the whole text when nothing is selected. The
  // window goes only once it is on the clipboard, so a copy that failed is not
  // mistaken for one that worked.
  copyAndDismiss(): void {
    const text = this.selection() || (this.docOf(this.activeId)?.toString() ?? "");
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
        { id: tab.id, title: this.info(tab).title, lines: () => doc?.iterLines() ?? [] },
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

  // The next tab in the strip, or with -1 the one before, round the ends.
  step(by: number): void {
    const shown = this.shown();
    const index = shown.findIndex((tab) => tab.id === this.activeId);
    this.goTo((index + by + shown.length) % shown.length);
  }

  // The tab at a place in the strip, from 0. Past the end means the last.
  goTo(index: number): void {
    const shown = this.shown();
    const tab = shown[Math.min(index, shown.length - 1)];
    if (tab) this.activate(tab.id);
  }

  // The tabs the strip has room for: those last in front, in strip order. Of
  // tabs never seen since that is remembered, the later ones.
  private shown(): Tab[] {
    if (this.room === undefined || this.tabs.length <= this.room) return [...this.tabs];
    const latest = this.tabs
      .map((tab, index) => ({ tab, index }))
      .sort((a, b) => b.tab.seen - a.tab.seen || b.index - a.index)
      .slice(0, Math.max(1, this.room))
      .map(({ tab }) => tab);
    return this.tabs.filter((tab) => latest.includes(tab));
  }

  // Later than any other tab, whatever the clock says.
  private see(tab: Tab): void {
    tab.seen = Math.max(Date.now(), ...this.tabs.map((each) => each.seen + 1));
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
    const copy = tab.copy;
    this.settle(tab);
    if (title !== tab.title || copy !== tab.copy) {
      tab.title = title;
      this.publish();
    }
  }

  // Puts text where the cursor is, in place of what is selected.
  private insert(text: string): void {
    const view = this.view;
    if (!view) return;
    this.hooks.onText();
    view.dispatch({
      ...view.state.replaceSelection(text),
      scrollIntoView: true,
      userEvent: "input.paste",
    });
  }

  private async fetch(id: string): Promise<Item> {
    const item = await this.backend.item(id);
    if (!item) throw new Error("it is no longer in the library");
    return item;
  }

  private used(id: string): void {
    this.backend.itemUsed(id).catch((error) => console.error("use not recorded", error));
  }

  // A kept text is no longer in the library: its working copies are plain tabs.
  private forget(id: string): void {
    this.items.delete(id);
    for (const tab of this.tabs) {
      if (tab.link?.itemId === id) {
        tab.link = undefined;
        tab.copy = undefined;
      }
    }
  }

  // Takes in a kept text as the library now holds it, and works out again how
  // each working copy of it stands.
  private learn(item: Item): void {
    this.items.set(item.id, { item, text: Text.of(item.content.split(/\r\n?|\n/)) });
    for (const tab of this.tabs) {
      if (tab.link?.itemId === item.id) this.settle(tab);
    }
  }

  // How a working copy stands to its kept text. A copy that holds the
  // library's text counts as taken from it, whatever it was taken from.
  private settle(tab: Tab): void {
    const kept = tab.link && this.items.get(tab.link.itemId);
    if (!tab.link || !kept) {
      tab.copy = undefined;
      return;
    }
    const { revision } = kept.item;
    if (!(this.docOf(tab.id) ?? tab.state.doc).eq(kept.text)) {
      tab.copy = tab.link.base === revision ? "edited" : "behind";
      return;
    }
    tab.copy = "kept";
    if (tab.link.base !== revision) {
      tab.link.base = revision;
      this.backend
        .rebaseCopy(tab.id, revision)
        .catch((error) => console.error("copy not rebased", error));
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
    this.hooks.onText();
    this.activeId = id;
    this.see(this.active());
    this.viewSave.markDirty(id);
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
    const tab = this.tabs.find((candidate) => candidate.id === id);
    const view = id === this.activeId && this.view ? readView(this.view) : tab?.view;
    return view && JSON.stringify({ ...view, seen: tab?.seen });
  }

  private toTab(buffer: Buffer): Tab {
    const text = EditorState.create({ doc: buffer.content, extensions: this.extensions });
    const view = parseView(buffer.view, text.doc.length);
    const state = view
      ? text.update({ selection: { anchor: view.anchor, head: view.head } }).state
      : text;
    const tab: Tab = { id: buffer.id, title: titleOf(state.doc), state, view, seen: 0 };
    tab.seen = parseSeen(buffer.view);
    if (buffer.link) {
      tab.link = { itemId: buffer.link.item.id, base: buffer.link.revision };
      this.learn(buffer.link.item);
      this.settle(tab);
    }
    return tab;
  }

  private info(tab: Tab): TabInfo {
    const kept = tab.link && this.items.get(tab.link.itemId)?.item;
    if (!kept || !tab.copy) return { id: tab.id, title: tab.title };
    const { id, name, group, color } = kept;
    return { id: tab.id, title: name, item: { id, name, group, color, state: tab.copy } };
  }

  private snapshot(): Tabs {
    return {
      tabs: this.tabs.map((tab) => this.info(tab)),
      activeId: this.activeId,
      shown: this.shown().map((tab) => tab.id),
    };
  }

  private publish(): void {
    this.current = this.snapshot();
    for (const listener of this.listeners) listener();
  }
}
