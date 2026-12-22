import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Found } from "./core";
import { KEYS } from "./kept";
import { useDismiss } from "./useDismiss";

type Props = {
  find: (query: string) => Promise<Found[]>;
  // Puts the text at the cursor. With `stay` the panel remains for the next one.
  onInsert: (id: string, stay: boolean) => void;
  onCopy: (id: string) => void;
  onOpen: (id: string) => void;
  // How the shortcut that keeps a text reads.
  keepKey: string;
  onClose: () => void;
};

// The kept texts, narrowed as the query is typed. The keyboard stays in the
// query field: arrows move, Enter inserts, and the foot names the other keys.
export function Library({ find, onInsert, onCopy, onOpen, keepKey, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found[]>();
  const [selected, setSelected] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current = true;
    find(query).then(
      (items) => {
        if (current) setFound(items);
      },
      (error: unknown) => console.error("kept texts not listed", error),
    );
    return () => {
      current = false;
    };
  }, [find, query]);

  const shown = found ?? [];
  const at = Math.min(selected, shown.length - 1);

  useEffect(() => field.current?.focus(), []);

  useDismiss(panel, onClose);

  useLayoutEffect(() => {
    list.current?.children[at]?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const insert = (id: string) => {
    onInsert(id, false);
    onClose();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const mod = event.metaKey || event.ctrlKey;
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    const entry = shown[at];
    if (step !== 0 && shown.length > 0) {
      setSelected((at + step + shown.length) % shown.length);
    } else if (event.key === "Enter" && entry) {
      if (mod) {
        onCopy(entry.id);
        onClose();
      } else if (event.altKey) {
        onOpen(entry.id);
        onClose();
      } else if (event.shiftKey) {
        onInsert(entry.id, true);
        field.current?.select();
      } else {
        insert(entry.id);
      }
    } else if (event.key === "Escape") {
      onClose();
    } else if (event.key !== "Enter") {
      return;
    }
    event.preventDefault();
  };

  return (
    <div className="overlay-layer">
      <div ref={panel} className="overlay switcher" role="dialog" aria-label="Library">
        <input
          className="switcher-query"
          aria-label="Find a kept text"
          placeholder="Find a kept text"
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
              className="switcher-row library-row"
              data-selected={index === at || undefined}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => insert(entry.id)}
            >
              <span className="dot" data-color={entry.color ?? undefined} />
              <span className="library-text">
                <span className="switcher-title">
                  <span className="switcher-name">{entry.name}</span>
                  {entry.group && <span className="library-group">{entry.group}</span>}
                </span>
                {entry.excerpt && <span className="switcher-excerpt">{entry.excerpt}</span>}
              </span>
            </button>
          ))}
          {found?.length === 0 && (
            <div className="switcher-note">
              {query.trim()
                ? "No kept text holds that."
                : `Nothing is kept yet. ${keepKey} keeps the tab you are in, or the text you have selected.`}
            </div>
          )}
        </div>
        {shown.length > 0 && (
          <div className="library-foot">
            <span>
              <kbd>{KEYS.enter}</kbd>Insert
            </span>
            <span>
              <kbd>{KEYS.stay}</kbd>Insert, stay
            </span>
            <span>
              <kbd>{KEYS.copy}</kbd>Copy and hide
            </span>
            <span>
              <kbd>{KEYS.open}</kbd>Open
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
