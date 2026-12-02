import { invoke } from "@tauri-apps/api/core";

export type Buffer = { id: string; content: string };

export function hideWindow(): void {
  void invoke("hide_window");
}

export function openBuffer(): Promise<Buffer> {
  return invoke("open_buffer");
}

export function saveBuffer(id: string, content: string): Promise<void> {
  return invoke("save_buffer", { id, content });
}
