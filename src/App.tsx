import { hideWindow } from "./core";
import { Editor } from "./editor/Editor";

export function App() {
  return (
    <div className="app">
      <header className="titlebar" data-tauri-drag-region />
      <Editor onDismiss={hideWindow} />
    </div>
  );
}
