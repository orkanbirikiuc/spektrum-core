import {
  type MouseEvent,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type WheelEvent,
} from "react";
import type { TabLayout } from "./prefs";
import type { Workspace } from "./workspace";

// The keyboard stays in the editor, so a press on the strip must not take the focus.
const keepFocus = (event: MouseEvent) => event.preventDefault();

// A mouse wheel only turns one way, so over the strip it moves the tabs sideways.
const scrollSideways = (event: WheelEvent<HTMLDivElement>) => {
  if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
    event.currentTarget.scrollLeft += event.deltaY;
  }
};

// The least a tab is drawn with, and what stands beside the tabs: the + and
// the count of the others. app.css draws them so.
const TAB_WIDTH = 114;
const NEW_WIDTH = 36;
const MORE_WIDTH = 66;
// The button that shows the tasks, at the end of the title bar.
const TASKS_WIDTH = 50;

type Props = {
  workspace: Workspace;
  layout: TabLayout;
  // How many tabs the "recent" layout shows at most.
  limit: number;
  // Opens the list of every tab.
  onMore: () => void;
};

export function TabStrip({ workspace, layout, limit, onMore }: Props) {
  const strip = useRef<HTMLDivElement>(null);
  const {
    tabs: all,
    activeId,
    shown,
  } = useSyncExternalStore(workspace.subscribe, workspace.getTabs);
  const list = useRef<HTMLDivElement>(null);

  const tabs = all.filter((tab) => shown.includes(tab.id));
  const hidden = all.length - tabs.length;

  // The strip shows as many tabs as can be read in it. Its own width gives way
  // to a passing message, so the room is taken from the title bar's.
  useLayoutEffect(() => {
    const bar = strip.current?.parentElement;
    if (layout !== "recent" || !bar) {
      workspace.setRoom(undefined);
      return;
    }
    const measure = () => {
      const width = bar.clientWidth - NEW_WIDTH - TASKS_WIDTH;
      const fits = (room: number) => Math.min(limit, Math.floor(room / TAB_WIDTH));
      const every = fits(width) >= all.length;
      workspace.setRoom(Math.max(1, every ? all.length : fits(width - MORE_WIDTH)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [workspace, layout, limit, all.length]);

  // Whatever changes in the strip, the active tab stays in sight.
  useLayoutEffect(() => {
    const index = tabs.findIndex((tab) => tab.id === activeId);
    list.current?.children[index]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tabs, activeId]);

  return (
    <div ref={strip} className="tabs" data-layout={layout} data-tauri-drag-region>
      <div
        ref={list}
        className="tab-list"
        role="tablist"
        data-tauri-drag-region
        onWheel={layout === "scroll" ? scrollSideways : undefined}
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
      {hidden > 0 && (
        <button
          type="button"
          tabIndex={-1}
          className="tab-more"
          title="The tabs used less recently"
          onMouseDown={(event) => {
            keepFocus(event);
            // The list closes on a press outside it, and this press opens it.
            event.stopPropagation();
          }}
          onClick={onMore}
        >
          {hidden} more
        </button>
      )}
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
