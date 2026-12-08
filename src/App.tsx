import { useCallback, useEffect, useRef, useState } from "react";
import { type Appearance, applyAppearance, DEFAULT, parseAppearance, resized } from "./appearance";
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
  const [appearance, setAppearance] = useState(DEFAULT);
  // The same two as above, for callbacks that outlive a render.
  const latest = useRef<{ workspace?: Workspace; appearance: Appearance }>({ appearance: DEFAULT });

  const show = useCallback((next: Appearance) => {
    latest.current.appearance = next;
    setAppearance(next);
    applyAppearance(next);
    latest.current.workspace?.remeasure();
  }, []);

  const changeAppearance = useCallback(
    (next: Appearance) => {
      show(next);
      core
        .saveSettings(JSON.stringify(next))
        .catch((error: unknown) => setProblem(`Settings not saved: ${error}`));
    },
    [show],
  );

  useEffect(() => {
    let current = true;
    core.openSession().then(
      (session) => {
        if (!current) return;
        show(parseAppearance(session.settings));
        const opened = new Workspace(core, session, {
          onDismiss: core.hideWindow,
          onSwitcher: () => setOverlay("switcher"),
          onSettings: () => setOverlay("settings"),
          onCopy: (text) => navigator.clipboard.writeText(text),
          onTextSize: (step) => changeAppearance(resized(latest.current.appearance, step)),
          onProblem: setProblem,
        });
        latest.current.workspace = opened;
        setWorkspace(opened);
      },
      (error: unknown) => setProblem(`Could not open your text: ${error}`),
    );
    return () => {
      current = false;
    };
  }, [show, changeAppearance]);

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
          appearance={appearance}
          onAppearance={changeAppearance}
          onClose={closeOverlay}
        />
      )}
    </div>
  );
}
