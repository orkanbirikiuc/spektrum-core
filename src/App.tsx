import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyAppearance, resized } from "./appearance";
import * as core from "./core";
import { EditorHost } from "./EditorHost";
import { ItemBar } from "./ItemBar";
import { Keep } from "./Keep";
import { bindingsFrom, type Command, commandFor, showKeys, tabFor } from "./keys";
import { Library } from "./Library";
import { DEFAULT_PREFS, type Prefs, parsePrefs, type TasksPanel } from "./prefs";
import { Settings } from "./Settings";
import { Switcher } from "./Switcher";
import type { SyncApi } from "./SyncSettings";
import { TabStrip } from "./TabStrip";
import { titleFrom } from "./tabSearch";
import { TaskBoard } from "./tasks/board";
import { Tasks, type TasksCall } from "./tasks/Tasks";
import { whenShown } from "./whenShown";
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

const copy = (text: string) => navigator.clipboard.writeText(text);

// How long a word on what was just done stays in the title bar.
const NOTICE_MS = 4000;

export function App() {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [problem, setProblem] = useState<string>();
  const [notice, setNotice] = useState<string>();
  // Sync waits for the owner: said in the title bar until they have acted.
  const [syncStopped, setSyncStopped] = useState(false);
  const [overlay, setOverlay] = useState<Overlay>();
  const [prefs, setPrefs] = useState(DEFAULT_PREFS);
  const [board] = useState(() => new TaskBoard(core));
  const [call, setCall] = useState<TasksCall>({ n: 0 });
  const tasksRoot = useRef<HTMLElement>(null);
  const bindings = useMemo(() => bindingsFrom(prefs.keys), [prefs.keys]);
  const panel = prefs.tasks.panel;
  // The same two as above, for callbacks that outlive a render.
  const latest = useRef<{ workspace?: Workspace; prefs: Prefs }>({ prefs: DEFAULT_PREFS });
  const fading = useRef<ReturnType<typeof setTimeout>>(undefined);

  const show = useCallback((next: Prefs) => {
    latest.current.prefs = next;
    setPrefs(next);
    applyAppearance(next);
    latest.current.workspace?.remeasure();
  }, []);

  const changePrefs = useCallback(
    (next: Prefs) => {
      show(next);
      core
        .saveSettings(JSON.stringify(next))
        .catch((error: unknown) => setProblem(`Settings not saved: ${error}`));
    },
    [show],
  );

  const showTasks = useCallback(
    (change: Partial<Prefs["tasks"]>) => {
      const { prefs } = latest.current;
      changePrefs({ ...prefs, tasks: { ...prefs.tasks, ...change } });
    },
    [changePrefs],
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
        show(parsePrefs(session.settings));
        const opened = new Workspace(core, session, {
          onDismiss: core.hideWindow,
          onText: () => {
            if (latest.current.prefs.tasks.panel === "page") showTasks({ panel: "closed" });
          },
          onKeep: (ask) => setOverlay({ kind: "keep", ask }),
          onNotice: say,
          onCopy: copy,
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
  }, [show, showTasks, say]);

  useEffect(() => core.onSettingsRequested(() => setOverlay({ kind: "settings" })), []);

  useEffect(() => board.start(), [board]);

  // On the whole window the tasks have the keyboard, and the text behind them
  // does not take it. Beside the text they have it only when they are asked for.
  useEffect(() => {
    if (!workspace || panel !== "page") return;
    workspace.elsewhere = () => tasksRoot.current?.focus();
    workspace.focus();
    return () => {
      workspace.elsewhere = undefined;
    };
  }, [workspace, panel]);

  const setPanel = useCallback(
    (next: TasksPanel) => {
      const { workspace } = latest.current;
      showTasks({ panel: next });
      if (workspace) workspace.elsewhere = undefined;
      if (next === "closed") workspace?.focus();
      else setCall(({ n }) => ({ n: n + 1 }));
    },
    [showTasks],
  );

  const run = useCallback(
    (command: Command, workspace: Workspace) => {
      const { prefs } = latest.current;
      const { panel } = prefs.tasks;
      const inTasks = tasksRoot.current?.contains(document.activeElement) ?? false;
      const size = (step: number) => changePrefs(resized(prefs, step));
      switch (command) {
        case "newTab":
          return void workspace.newTab();
        case "closeTab":
          // It closes what the owner is looking at.
          return inTasks ? setPanel("closed") : void workspace.closeTab();
        case "reopenTab":
          return void workspace.reopenTab();
        case "nextTab":
          return workspace.step(1);
        case "previousTab":
          return workspace.step(-1);
        case "switcher":
        case "library":
        case "settings":
          return setOverlay({ kind: command });
        case "tasks":
          return setPanel(panel === "side" && inTasks ? "closed" : "side");
        case "tasksPage":
          return setPanel(panel === "page" ? "closed" : "page");
        case "addTask": {
          const text = inTasks ? "" : workspace.selection().trim();
          const lines = text.split("\n");
          const capture = { title: titleFrom(lines), note: lines.length > 1 ? text : "" };
          if (panel === "closed") showTasks({ panel: "side" });
          return setCall(({ n }) => ({ n: n + 1, capture }));
        }
        // These two are about the text, which must be in sight.
        case "keep":
          return panel === "page" ? undefined : workspace.keep();
        case "copyHide":
          return panel === "page" ? undefined : workspace.copyAndDismiss();
        case "larger":
          return size(1);
        case "smaller":
          return size(-1);
        case "defaultSize":
          return size(0);
      }
    },
    [changePrefs, setPanel, showTasks],
  );

  // The keyboard goes back to the text, or to the tasks on the whole window.
  const closeOverlay = useCallback(() => {
    setOverlay(undefined);
    workspace?.focus();
  }, [workspace]);

  // Every shortcut of the app, wherever in the window the keyboard is. An
  // overlay has its own keys, and its own shortcut closes it again.
  useEffect(() => {
    if (!workspace) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const command = commandFor(event, bindings);
      const tab = tabFor(event);
      if (overlay) {
        const mine = overlay.kind === "switcher" || overlay.kind === "library";
        if (!mine || command !== overlay.kind) return;
        closeOverlay();
      } else if (command) {
        if (!event.repeat || command === "nextTab" || command === "previousTab") {
          run(command, workspace);
        }
      } else if (tab !== undefined) {
        workspace.goTo(tab);
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  // Sync changed the library under the tabs that are working copies.
  useEffect(() => {
    if (!workspace) return;
    const { changed, stop } = whenShown(() => void workspace.refreshItems());
    const unlisten = core.onLibraryChanged(changed);
    return () => {
      unlisten();
      stop();
    };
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

  const keepKey = showKeys(bindings.keep[0] ?? "");

  return (
    <div className="app">
      <header className="titlebar" data-tauri-drag-region>
        {workspace && (
          <TabStrip
            workspace={workspace}
            layout={prefs.tabs}
            limit={prefs.tabLimit}
            onMore={() => setOverlay({ kind: "switcher" })}
          />
        )}
        {problem || syncStopped ? (
          <span className="problem">{problem ?? "Sync has stopped. The settings say why."}</span>
        ) : (
          notice && <span className="notice">{notice}</span>
        )}
        <button
          type="button"
          tabIndex={-1}
          className="icon-button tasks-button"
          aria-label="Tasks"
          title={`Tasks (${showKeys(bindings.tasks[0] ?? "")})`}
          aria-pressed={panel !== "closed"}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setPanel(panel === "closed" ? "side" : "closed")}
        >
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M1.5 3l1 1L4.2 2M1.5 8.5l1 1 1.7-2M6.5 3.2h4M6.5 8.7h4" />
          </svg>
        </button>
      </header>
      <main className="body">
        <div className="writing">
          {workspace && (
            <ItemBar workspace={workspace} groups={core.itemGroups} keepKey={keepKey} />
          )}
          {workspace && <EditorHost workspace={workspace} />}
        </div>
        {workspace && panel !== "closed" && (
          <Tasks
            board={board}
            panel={panel}
            view={prefs.tasks.view}
            onView={(view) => showTasks({ view })}
            call={call}
            root={tasksRoot}
            onLeave={() => (panel === "page" ? core.hideWindow() : workspace.focus())}
            onPanel={setPanel}
            onInsert={(text) => workspace.insertText(text)}
            onNotice={say}
          />
        )}
      </main>
      {workspace && overlay?.kind === "switcher" && (
        <Switcher workspace={workspace} onClose={closeOverlay} />
      )}
      {workspace && overlay?.kind === "library" && (
        <Library
          find={core.findItems}
          onInsert={(id, stay) => void workspace.insertItem(id, stay)}
          onCopy={(id) => void workspace.copyItem(id)}
          onOpen={(id) => void workspace.openItem(id)}
          keepKey={keepKey}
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
          prefs={prefs}
          onPrefs={changePrefs}
          bindings={bindings}
          sync={SYNC}
          program={core.agentCommand}
          onCopy={copy}
          onClose={closeOverlay}
        />
      )}
    </div>
  );
}
