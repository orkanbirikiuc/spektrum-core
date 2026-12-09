import {
  type MouseEvent,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type WheelEvent,
} from "react";
import type { Workspace } from "./workspace";

// The keyboard stays in the editor, so a press on the strip must not take the focus.
const keepFocus = (event: MouseEvent) => event.preventDefault();

// A mouse wheel only turns one way, so over the strip it moves the tabs sideways.
const scrollSideways = (event: WheelEvent<HTMLDivElement>) => {
  if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
    event.currentTarget.scrollLeft += event.deltaY;
  }
};

export function TabStrip({ workspace }: { workspace: Workspace }) {
  const { tabs, activeId } = useSyncExternalStore(workspace.subscribe, workspace.getTabs);
  const list = useRef<HTMLDivElement>(null);

  // Whatever changes in the strip, the active tab stays in sight.
  useLayoutEffect(() => {
    const index = tabs.findIndex((tab) => tab.id === activeId);
    list.current?.children[index]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tabs, activeId]);

  return (
    <div className="tabs" data-tauri-drag-region>
      <div
        ref={list}
        className="tab-list"
        role="tablist"
        data-tauri-drag-region
        onWheel={scrollSideways}
      >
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
              {tab.item && (
                <span
                  className="dot"
                  data-color={tab.item.color ?? undefined}
                  data-state={tab.item.state}
                />
              )}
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
      </div>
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
