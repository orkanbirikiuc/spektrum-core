import { type MouseEvent, useSyncExternalStore } from "react";
import type { Workspace } from "./workspace";

// The keyboard stays in the editor, so a press on the strip must not take the focus.
const keepFocus = (event: MouseEvent) => event.preventDefault();

export function TabStrip({ workspace }: { workspace: Workspace }) {
  const { tabs, activeId } = useSyncExternalStore(workspace.subscribe, workspace.getTabs);

  return (
    <div className="tabs" role="tablist" data-tauri-drag-region>
      {tabs.map((tab) => (
        <div key={tab.id} className="tab" data-active={tab.id === activeId || undefined}>
          <button
            type="button"
            role="tab"
            aria-selected={tab.id === activeId}
            tabIndex={-1}
            className="tab-select"
            onMouseDown={keepFocus}
            onClick={() => workspace.activate(tab.id)}
            onAuxClick={(event) => {
              if (event.button === 1) void workspace.closeTab(tab.id);
            }}
          >
            {tab.title || <span className="untitled">Untitled</span>}
          </button>
          <button
            type="button"
            aria-label="Close tab"
            tabIndex={-1}
            className="icon-button tab-close"
            onMouseDown={keepFocus}
            onClick={() => void workspace.closeTab(tab.id)}
          >
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d="M3 3l6 6M9 3l-6 6" />
            </svg>
          </button>
        </div>
      ))}
      <button
        type="button"
        aria-label="New tab"
        tabIndex={-1}
        className="icon-button tab-new"
        onMouseDown={keepFocus}
        onClick={() => void workspace.newTab()}
      >
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path d="M6 2v8M2 6h8" />
        </svg>
      </button>
    </div>
  );
}
