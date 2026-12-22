import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

// A text kept in the library under a name. `revision` counts the texts it has held.
export type Item = {
  id: string;
  name: string;
  content: string;
  group: string | null;
  color: string | null;
  revision: number;
};

// What makes a tab a working copy: the kept text as the library holds it now,
// and the revision of it the copy was taken from.
export type Link = { item: Item; revision: number };

// An open buffer is a tab. `position` is its place in the strip. `view` is the
// cursor and scroll as the UI last stored them.
export type Buffer = {
  id: string;
  content: string;
  position: number;
  view: string | null;
  link: Link | null;
};

// A kept text as a list shows it, with the line a search found it by or its first line.
export type Found = {
  id: string;
  name: string;
  group: string | null;
  color: string | null;
  excerpt: string;
};

// What keeping a working copy came to. "moved" says the library holds a text
// the copy was not taken from, and that nothing was changed.
export type Kept = { outcome: "done" | "moved"; item: Item };

// What a launch brings back: the tabs, the one that was in front, and the
// interface's own settings as it last stored them.
export type Session = { buffers: Buffer[]; active: string | null; settings: string | null };

// A closed buffer as a list shows it: the start of its text, when it was
// closed, and the line a search found it by.
export type Closed = { id: string; head: string; excerpt: string | null; closed_at: number };

// Something said about a task, by the owner when `by` is null.
export type TaskComment = { id: string; by: string | null; text: string; created_at: number };

// A thing to do. `who` is whose it is and `by` who made it, null for the
// owner. `day` is the day it is meant for, as "2026-12-22".
export type Task = {
  id: string;
  title: string;
  note: string;
  tags: string[];
  who: string | null;
  by: string | null;
  // "open", "doing" or "done". Anything else is from a later build, and open.
  state: string;
  day: string | null;
  rank: string;
  created_at: number;
  done_at: number | null;
  // The oldest first.
  comments: TaskComment[];
};

// The members a change sets. The others stay as they are.
export type TaskChange = Partial<
  Omit<Task, "id" | "created_at" | "note" | "comments"> & { note: string | null }
>;

// A saved view of the tasks. `query` is in the language of src/tasks/query.ts.
export type TaskView = { id: string; name: string; query: string; rank: string };

export function hideWindow(): void {
  void invoke("hide_window");
}

export function openSession(): Promise<Session> {
  return invoke("open_session");
}

export function saveView(id: string, view: string): Promise<void> {
  return invoke("save_view", { id, view });
}

export function saveSettings(settings: string): Promise<void> {
  return invoke("save_settings", { settings });
}

export function setActive(id: string): Promise<void> {
  return invoke("set_active", { id });
}

export function saveBuffer(id: string, content: string): Promise<void> {
  return invoke("save_buffer", { id, content });
}

export function createBuffer(): Promise<Buffer> {
  return invoke("create_buffer");
}

// Resolves to the fresh buffer that replaces the last one closed, if it was the last.
export function closeBuffer(id: string): Promise<Buffer | null> {
  return invoke("close_buffer", { id });
}

// The most recently closed buffer where it was, or the one named, as the last tab.
export function reopenBuffer(id?: string): Promise<Buffer | null> {
  return invoke("reopen_buffer", { id: id ?? null });
}

// Most recently closed first. With a query, only those whose text holds it.
export function closedBuffers(query: string): Promise<Closed[]> {
  return invoke("closed_buffers", { query });
}

// The kept texts, the most recently used first. With a query, those that hold every word of it.
export function findItems(query: string): Promise<Found[]> {
  return invoke("find_items", { query });
}

export function item(id: string): Promise<Item | null> {
  return invoke("item", { id });
}

// Keeps a text under a name. With a buffer, that tab becomes a working copy of it.
export function keepNew(
  name: string,
  content: string,
  group: string | null,
  buffer: string | null,
): Promise<Item> {
  return invoke("keep_new", { name, content, group, buffer });
}

// Puts a working copy's text in the place of the kept one, if `base` is the
// revision the library holds now.
export function keep(
  id: string,
  content: string,
  base: number,
  buffer: string | null,
): Promise<Kept> {
  return invoke("keep", { id, content, base, buffer });
}

export function describeItem(
  id: string,
  name: string,
  group: string | null,
  color: string | null,
): Promise<Item> {
  return invoke("describe_item", { id, name, group, color });
}

// Takes a text out of the library. Its working copies stay as ordinary tabs.
export function removeItem(id: string): Promise<void> {
  return invoke("remove_item", { id });
}

// The working copy of a kept text that is already open, or a new one as the last tab.
export function openItem(id: string): Promise<Buffer> {
  return invoke("open_item", { id });
}

export function rebaseCopy(buffer: string, revision: number): Promise<void> {
  return invoke("rebase_copy", { buffer, revision });
}

// A kept text was inserted, copied or opened. Lists put it first from now on.
export function itemUsed(id: string): Promise<void> {
  return invoke("use_item", { id });
}

export function itemGroups(): Promise<string[]> {
  return invoke("item_groups");
}

export function addTaskComment(task: string, text: string): Promise<Task> {
  return invoke("add_task_comment", { task, text });
}

export function removeTaskComment(task: string, id: string): Promise<Task> {
  return invoke("remove_task_comment", { task, id });
}

// Where this copy of the app is, which is what an agent starts.
export function agentCommand(): Promise<string> {
  return invoke("agent_command");
}

// Every task that was not removed, done ones too.
export function tasks(): Promise<Task[]> {
  return invoke("tasks");
}

export function addTask(task: TaskChange): Promise<Task> {
  return invoke("add_task", { task });
}

export function changeTask(id: string, change: TaskChange): Promise<Task> {
  return invoke("change_task", { id, change });
}

// Puts a task right after another in the owner's order, or right before it.
export function placeTask(id: string, beside: string, after: boolean): Promise<Task> {
  return invoke("place_task", { id, beside, after });
}

export function removeTask(id: string): Promise<void> {
  return invoke("remove_task", { id });
}

export function restoreTask(id: string): Promise<Task> {
  return invoke("restore_task", { id });
}

export function taskViews(): Promise<TaskView[]> {
  return invoke("task_views");
}

// Changes a view, or without an id makes one.
export function saveTaskView(id: string | null, name: string, query: string): Promise<TaskView> {
  return invoke("save_task_view", { id, name, query });
}

export function removeTaskView(id: string): Promise<void> {
  return invoke("remove_task_view", { id });
}

// Why sync stands still until the owner acts.
export type Stopped =
  | { why: "unauthorized" | "too_old" | "other_server" }
  // The server was restored from a backup and began this epoch.
  | { why: "restored"; epoch: number };

export type SyncStatus = {
  // The server's address, when the library is connected to one.
  url: string | null;
  // What the server calls this device.
  device: string | null;
  // When a round with the server last ended well.
  last: number | null;
  // What kept the last round from ending well, if it is worth trying again.
  error: string | null;
  stopped: Stopped | null;
  // Records set aside unread until this copy is updated, and those the server refused.
  held: number;
  refused: number;
};

// "different" says the address is another server than the library last
// synced with, and that nothing was done.
export type Connected = { result: "connected"; status: SyncStatus } | { result: "different" };

export function syncStatus(): Promise<SyncStatus> {
  return invoke("sync_status");
}

// Rejects with the reason when the server cannot be reached or refuses the token.
export function syncConnect(url: string, token: string, merge: boolean): Promise<Connected> {
  return invoke("sync_connect", { url, token, merge });
}

export function syncDisconnect(): Promise<SyncStatus> {
  return invoke("sync_disconnect");
}

export function syncNow(): Promise<void> {
  return invoke("sync_now");
}

// Goes on with a server that was restored from a backup.
export function syncContinue(): Promise<SyncStatus> {
  return invoke("sync_continue");
}

// The window came up. The core decides whether a round is due.
export function syncShown(): void {
  void invoke("sync_shown");
}

function on(event: string, handler: () => void): () => void {
  const stop = listen(event, handler);
  return () => void stop.then((unlisten) => unlisten());
}

// Sync changed the library. Returns the way to stop listening.
export function onLibraryChanged(handler: () => void): () => void {
  return on("library-changed", handler);
}

// Sync changed the tasks or their views.
export function onTasksChanged(handler: () => void): () => void {
  return on("tasks-changed", handler);
}

// A round with the server ended, well or not.
export function onSyncChanged(handler: () => void): () => void {
  return on("sync-changed", handler);
}

// The chord that shows and hides the window, and whether the system gave it to us.
export type Summon = { chord: string; registered: boolean };

export function summonShortcut(): Promise<Summon> {
  return invoke("summon_shortcut");
}

// Rejects with the reason when the system refuses the chord. The old one then stays.
export function setSummonShortcut(chord: string): Promise<Summon> {
  return invoke("set_summon_shortcut", { chord });
}

// The tray menu asked for the settings. Returns the way to stop listening.
export function onSettingsRequested(handler: () => void): () => void {
  return on("settings", handler);
}

// Lets the core time the show path. It ignores this unless SPEKTRUM_MEASURE is set.
export function reportFirstFrameAfterFocus(): void {
  window.addEventListener("focus", () => {
    requestAnimationFrame(() => requestAnimationFrame(() => void invoke("painted")));
  });
}
