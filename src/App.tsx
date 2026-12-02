import { useCallback, useEffect, useState } from "react";
import { type Buffer, hideWindow, openBuffer } from "./core";
import { Editor } from "./editor/Editor";

export function App() {
  const [buffer, setBuffer] = useState<Buffer>();
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    openBuffer().then(setBuffer, (error) => setProblem(`Could not open your text: ${error}`));
  }, []);

  const onSaveResult = useCallback((error: unknown) => {
    setProblem(error === undefined ? undefined : `Not saved: ${error}`);
  }, []);

  return (
    <div className="app">
      <header className="titlebar" data-tauri-drag-region>
        {problem && <span className="problem">{problem}</span>}
      </header>
      {buffer && <Editor buffer={buffer} onDismiss={hideWindow} onSaveResult={onSaveResult} />}
    </div>
  );
}
