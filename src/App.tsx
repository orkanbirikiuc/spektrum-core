import { useCallback, useEffect, useState } from "react";
import * as core from "./core";
import { EditorHost } from "./EditorHost";
import { Settings } from "./Settings";
import { Switcher } from "./Switcher";
import { TabStrip } from "./TabStrip";
import { Workspace } from "./workspace";

// What floats over the editor, one at a time.
type Overlay = "switcher" | "settings";

export function App() {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [problem, setProblem] = useState<string>();
  const [overlay, setOverlay] = useState<Overlay>();

  useEffect(() => {
    let current = true;
    core.openSession().then(
      (session) => {
        if (!current) return;
        setWorkspace(
          new Workspace(core, session, {
            onDismiss: core.hideWindow,
            onSwitcher: () => setOverlay("switcher"),
            onSettings: () => setOverlay("settings"),
            onCopy: (text) => navigator.clipboard.writeText(text),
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

  useEffect(() => core.onSettingsRequested(() => setOverlay("settings")), []);

  // The keyboard goes back to the editor, wherever the overlay leaves it.
  const closeOverlay = useCallback(() => {
    setOverlay(undefined);
    workspace?.focus();
  }, [workspace]);

  return (
    <div className="app">
      <header className="titlebar" data-tauri-drag-region>
        {workspace && <TabStrip workspace={workspace} />}
        {problem && <span className="problem">{problem}</span>}
      </header>
      {workspace && <EditorHost workspace={workspace} />}
      {workspace && overlay === "switcher" && (
        <Switcher workspace={workspace} onClose={closeOverlay} />
      )}
      {overlay === "settings" && (
        <Settings
          read={core.summonShortcut}
          change={core.setSummonShortcut}
          onClose={closeOverlay}
        />
      )}
    </div>
  );
}
