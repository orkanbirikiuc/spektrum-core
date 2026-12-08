import { type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ago, type Entry } from "./tabSearch";
import type { Workspace } from "./workspace";

// More rows than this are not drawn. Typing narrows the list.
const SHOWN = 100;

// Every tab, open and closed, filtered as the query is typed. The keyboard
// stays in the query field: arrows move, Enter goes there, Escape closes.
export function Switcher({ workspace, onClose }: { workspace: Workspace; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [closed, setClosed] = useState<Entry[]>([]);
  const [selected, setSelected] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const now = useMemo(() => Date.now(), []);

  const open = useMemo(() => workspace.findOpen(query), [workspace, query]);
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
  }, [workspace, query]);

  const entries = useMemo(() => [...open, ...closed], [open, closed]);
  const shown = entries.slice(0, SHOWN);
  const at = Math.min(selected, shown.length - 1);

  useEffect(() => field.current?.focus(), []);

  // A press anywhere else closes it, and so does the window losing the focus.
  useEffect(() => {
    const away = (event: MouseEvent) => {
      if (!panel.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("mousedown", away);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("mousedown", away);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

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
    } else if (event.key === "Escape" || (event.key === "p" && (event.metaKey || event.ctrlKey))) {
      onClose();
    } else {
      return;
    }
    event.preventDefault();
  };

  return (
    <div className="switcher-layer">
      <div ref={panel} className="switcher" role="dialog" aria-label="Tabs">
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
      </div>
    </div>
  );
}
