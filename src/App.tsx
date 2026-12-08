import { useCallback, useEffect, useState } from "react";
import * as core from "./core";
import { EditorHost } from "./EditorHost";
import { Switcher } from "./Switcher";
import { TabStrip } from "./TabStrip";
import { Workspace } from "./workspace";

export function App() {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [problem, setProblem] = useState<string>();
  const [switching, setSwitching] = useState(false);

  useEffect(() => {
    let current = true;
    core.openSession().then(
      (session) => {
        if (!current) return;
        setWorkspace(
          new Workspace(core, session, {
            onDismiss: core.hideWindow,
            onSwitcher: () => setSwitching(true),
            onProblem: setProblem,
          }),
        );
      },
      (error: unknown) => setProblem(`Could not open your text: ${error}`),
    );
    return () => {
      current = false;
    };
  }, []);

  // The keyboard goes back to the editor, wherever the switcher leaves it.
  const closeSwitcher = useCallback(() => {
    setSwitching(false);
    workspace?.focus();
  }, [workspace]);

  return (
    <div className="app">
      <header className="titlebar" data-tauri-drag-region>
        {workspace && <TabStrip workspace={workspace} />}
        {problem && <span className="problem">{problem}</span>}
      </header>
      {workspace && <EditorHost workspace={workspace} />}
      {workspace && switching && <Switcher workspace={workspace} onClose={closeSwitcher} />}
    </div>
  );
}
