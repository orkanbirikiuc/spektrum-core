import { invoke } from "@tauri-apps/api/core";

// An open buffer is a tab. `position` is its place in the strip.
export type Buffer = { id: string; content: string; position: number };

export function hideWindow(): void {
  void invoke("hide_window");
}

export function openBuffers(): Promise<Buffer[]> {
  return invoke("open_buffers");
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

export function reopenBuffer(): Promise<Buffer | null> {
  return invoke("reopen_buffer");
}

// Lets the core time the show path. It ignores this unless SPEKTRUM_MEASURE is set.
export function reportFirstFrameAfterFocus(): void {
  window.addEventListener("focus", () => {
    requestAnimationFrame(() => requestAnimationFrame(() => void invoke("painted")));
  });
}
