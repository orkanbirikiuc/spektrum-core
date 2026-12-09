import { useCallback, useEffect, useRef, useState } from "react";
import { type Appearance, applyAppearance, DEFAULT, parseAppearance, resized } from "./appearance";
import * as core from "./core";
import { EditorHost } from "./EditorHost";
import { ItemBar } from "./ItemBar";
import { Keep } from "./Keep";
import { Library } from "./Library";
import { Settings } from "./Settings";
import { Switcher } from "./Switcher";
import type { SyncApi } from "./SyncSettings";
import { TabStrip } from "./TabStrip";
import { type KeepAsk, Workspace } from "./workspace";

// What floats over the editor, one at a time.
type Overlay =
  | { kind: "switcher" | "settings" | "library" }
  // Keeping waits for a name or a choice.
  | { kind: "keep"; ask: KeepAsk };

const SYNC: SyncApi = {
  status: core.syncStatus,
  connect: core.syncConnect,
  disconnect: core.syncDisconnect,
  now: core.syncNow,
  goOn: core.syncContinue,
  onChanged: core.onSyncChanged,
};

// How long a word on what was just done stays in the title bar.
const NOTICE_MS = 4000;

export function App() {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [problem, setProblem] = useState<string>();
  const [notice, setNotice] = useState<string>();
  // Sync waits for the owner: said in the title bar until they have acted.
  const [syncStopped, setSyncStopped] = useState(false);
  const [overlay, setOverlay] = useState<Overlay>();
  const [appearance, setAppearance] = useState(DEFAULT);
  // The same two as above, for callbacks that outlive a render.
  const latest = useRef<{ workspace?: Workspace; appearance: Appearance }>({ appearance: DEFAULT });
  const fading = useRef<ReturnType<typeof setTimeout>>(undefined);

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

  const say = useCallback((message: string) => {
    setNotice(message);
    clearTimeout(fading.current);
    fading.current = setTimeout(() => setNotice(undefined), NOTICE_MS);
  }, []);

  useEffect(() => {
    let current = true;
    core.openSession().then(
      (session) => {
        if (!current) return;
        show(parseAppearance(session.settings));
        const opened = new Workspace(core, session, {
          onDismiss: core.hideWindow,
          onSwitcher: () => setOverlay({ kind: "switcher" }),
          onSettings: () => setOverlay({ kind: "settings" }),
          onLibrary: () => setOverlay({ kind: "library" }),
          onKeep: (ask) => setOverlay({ kind: "keep", ask }),
          onNotice: say,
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
  }, [show, changeAppearance, say]);

  useEffect(() => core.onSettingsRequested(() => setOverlay({ kind: "settings" })), []);

  // Sync changed the library under the tabs that are working copies.
  useEffect(() => {
    if (!workspace) return;
    return core.onLibraryChanged(() => void workspace.refreshItems());
  }, [workspace]);

  useEffect(() => {
    const read = () =>
      core.syncStatus().then(
        (status) => setSyncStopped(status.stopped !== null),
        (error: unknown) => console.error("sync status not read", error),
      );
    read();
    return core.onSyncChanged(read);
  }, []);

  // The window coming up is a moment to sync, if no round ran lately.
  useEffect(() => {
    window.addEventListener("focus", core.syncShown);
    return () => window.removeEventListener("focus", core.syncShown);
  }, []);

  // The keyboard goes back to the editor, wherever the overlay leaves it.
  const closeOverlay = useCallback(() => {
    setOverlay(undefined);
    workspace?.focus();
  }, [workspace]);

  return (
    <div className="app">
      <header className="titlebar" data-tauri-drag-region>
        {workspace && <TabStrip workspace={workspace} />}
        {problem || syncStopped ? (
          <span className="problem">{problem ?? "Sync has stopped. The settings say why."}</span>
        ) : (
          notice && <span className="notice">{notice}</span>
        )}
      </header>
      {workspace && <ItemBar workspace={workspace} groups={core.itemGroups} />}
      {workspace && <EditorHost workspace={workspace} />}
      {workspace && overlay?.kind === "switcher" && (
        <Switcher workspace={workspace} onClose={closeOverlay} />
      )}
      {workspace && overlay?.kind === "library" && (
        <Library
          find={core.findItems}
          onInsert={(id, stay) => void workspace.insertItem(id, stay)}
          onCopy={(id) => void workspace.copyItem(id)}
          onOpen={(id) => void workspace.openItem(id)}
          onClose={closeOverlay}
        />
      )}
      {workspace && overlay?.kind === "keep" && (
        <Keep
          ask={overlay.ask}
          groups={core.itemGroups}
          onNew={(name, group, text, tab) => void workspace.keepNew(name, group, text, tab)}
          onReplace={(tab) => void workspace.keepChanges(tab, true)}
          onClose={closeOverlay}
        />
      )}
      {overlay?.kind === "settings" && (
        <Settings
          read={core.summonShortcut}
          change={core.setSummonShortcut}
          appearance={appearance}
          onAppearance={changeAppearance}
          sync={SYNC}
          onClose={closeOverlay}
        />
      )}
    </div>
  );
}
