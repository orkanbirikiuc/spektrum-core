import { useEffect, useState } from "react";
import * as core from "./core";
import { EditorHost } from "./EditorHost";
import { TabStrip } from "./TabStrip";
import { Workspace } from "./workspace";

export function App() {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    let current = true;
    core.openSession().then(
      (session) => {
        if (!current) return;
        setWorkspace(
          new Workspace(core, session, { onDismiss: core.hideWindow, onProblem: setProblem }),
        );
      },
      (error: unknown) => setProblem(`Could not open your text: ${error}`),
    );
    return () => {
      current = false;
    };
  }, []);

  return (
    <div className="app">
      <header className="titlebar" data-tauri-drag-region>
        {workspace && <TabStrip workspace={workspace} />}
        {problem && <span className="problem">{problem}</span>}
      </header>
      {workspace && <EditorHost workspace={workspace} />}
    </div>
  );
}
