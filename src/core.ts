import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

// An open buffer is a tab. `position` is its place in the strip. `view` is the
// cursor and scroll as the UI last stored them.
export type Buffer = { id: string; content: string; position: number; view: string | null };

// What a launch brings back: the tabs, the one that was in front, and the
// interface's own settings as it last stored them.
export type Session = { buffers: Buffer[]; active: string | null; settings: string | null };

// A closed buffer as a list shows it: the start of its text, when it was
// closed, and the line a search found it by.
export type Closed = { id: string; head: string; excerpt: string | null; closed_at: number };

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
  const stop = listen("settings", handler);
  return () => void stop.then((unlisten) => unlisten());
}

// Lets the core time the show path. It ignores this unless SPEKTRUM_MEASURE is set.
export function reportFirstFrameAfterFocus(): void {
  window.addEventListener("focus", () => {
    requestAnimationFrame(() => requestAnimationFrame(() => void invoke("painted")));
  });
}
