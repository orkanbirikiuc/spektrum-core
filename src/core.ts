import { invoke } from "@tauri-apps/api/core";

export function hideWindow(): void {
  void invoke("hide_window");
}
