import { invoke } from "@tauri-apps/api/core";

// An open buffer is a tab. `position` is its place in the strip. `view` is the
// cursor and scroll as the UI last stored them.
export type Buffer = { id: string; content: string; position: number; view: string | null };

// What a launch brings back: the tabs, and the one that was in front.
export type Session = { buffers: Buffer[]; active: string | null };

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

// Lets the core time the show path. It ignores this unless SPEKTRUM_MEASURE is set.
export function reportFirstFrameAfterFocus(): void {
  window.addEventListener("focus", () => {
    requestAnimationFrame(() => requestAnimationFrame(() => void invoke("painted")));
  });
}
