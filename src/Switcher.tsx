import {
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { showKeys } from "./keys";
import { ago, type Entry } from "./tabSearch";
import { useDismiss } from "./useDismiss";
import type { Workspace } from "./workspace";

// More rows than this are not drawn. Typing narrows the list.
const SHOWN = 100;

// Every tab, open and closed, filtered as the query is typed. The keyboard
// stays in the query field: arrows move, Enter goes there, Mod+Backspace closes
// a tab, Escape leaves.
export function Switcher({ workspace, onClose }: { workspace: Workspace; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [closed, setClosed] = useState<Entry[]>([]);
  const [selected, setSelected] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const now = useMemo(() => Date.now(), []);

  const tabs = useSyncExternalStore(workspace.subscribe, workspace.getTabs);
  const hidden = tabs.tabs.length - tabs.shown.length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the tabs are what is searched
  const open = useMemo(() => workspace.findOpen(query), [workspace, query, tabs]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a tab that was closed joins the list
  useEffect(() => {
    let current = true;
    workspace.findClosed(query).then(
      (found) => {
        if (current) setClosed(found);
      },
      (error: unknown) => console.error("closed tabs not listed", error),
    );
    return () => {
      current = false;
    };
  }, [workspace, query, tabs]);

  const entries = useMemo(() => [...open, ...closed], [open, closed]);
  const shown = entries.slice(0, SHOWN);
  const at = Math.min(selected, shown.length - 1);

  useEffect(() => field.current?.focus(), []);

  useDismiss(panel, onClose);

  useLayoutEffect(() => {
    list.current?.children[at]?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const choose = (entry: Entry | undefined) => {
    if (!entry) return;
    onClose();
    if (entry.closedAt === undefined) workspace.activate(entry.id);
    else void workspace.reopenTab(entry.id);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step !== 0 && shown.length > 0) {
      setSelected((at + step + shown.length) % shown.length);
    } else if (event.key === "Enter") {
      choose(shown[at]);
    } else if (event.key === "Backspace" && (event.metaKey || event.ctrlKey)) {
      const entry = shown[at];
      // Over a closed tab the key would do nothing the owner can see.
      if (entry && entry.closedAt === undefined) void workspace.closeTab(entry.id);
    } else if (event.key === "Escape") {
      onClose();
    } else {
      return;
    }
    event.preventDefault();
  };

  return (
    <div className="overlay-layer">
      <div ref={panel} className="overlay switcher" role="dialog" aria-label="Tabs">
        <input
          className="switcher-query"
          aria-label="Find a tab"
          placeholder="Find a tab, open or closed"
          ref={field}
          spellCheck={false}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
          }}
          onKeyDown={onKeyDown}
        />
        <div ref={list} className="switcher-list" role="listbox">
          {shown.map((entry, index) => (
            <button
              key={entry.id}
              type="button"
              role="option"
              aria-selected={index === at}
              tabIndex={-1}
              className="switcher-row"
              data-selected={index === at || undefined}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(entry)}
            >
              <span className="switcher-title">
                <span className="switcher-name">
                  {entry.title || <span className="untitled">Untitled</span>}
                </span>
                {entry.closedAt !== undefined && (
                  <span className="switcher-closed">closed {ago(entry.closedAt, now)}</span>
                )}
              </span>
              {entry.excerpt && <span className="switcher-excerpt">{entry.excerpt}</span>}
            </button>
          ))}
          {shown.length === 0 && <div className="switcher-note">No tab holds that.</div>}
          {entries.length > SHOWN && (
            <div className="switcher-note">{entries.length - SHOWN} more. Type to narrow.</div>
          )}
        </div>
        <div className="library-foot">
          <span>
            <kbd>{showKeys("Enter")}</kbd>Go there
          </span>
          <span>
            <kbd>{showKeys("Mod+Backspace")}</kbd>Close the tab
          </span>
          {hidden > 0 && (
            <button
              type="button"
              tabIndex={-1}
              className="foot-action"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => void workspace.closeHidden()}
            >
              Close the {hidden} not in the strip
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
