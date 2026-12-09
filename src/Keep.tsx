import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useDismiss } from "./useDismiss";
import type { KeepAsk } from "./workspace";

type Props = {
  ask: KeepAsk;
  // The groups in use, to offer while one is typed.
  groups: () => Promise<string[]>;
  onNew: (name: string, group: string | null, text: string, tab: string | null) => void;
  // Puts the tab's text over the later one the library holds.
  onReplace: (tab: string) => void;
  onClose: () => void;
};

// What keeping asks before it does anything: a name for a new text, or, when
// the library went on to a later text than the copy was taken from, what to
// do with this one.
export function Keep({ ask, groups, onNew, onReplace, onClose }: Props) {
  // Chosen when the library had moved on: keep this text as a new one after all.
  const [apart, setApart] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useDismiss(panel, onClose);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    onClose();
  };

  const naming: Extract<KeepAsk, { kind: "name" }> | undefined =
    ask.kind === "name"
      ? ask
      : apart
        ? { ...ask, kind: "name", suggested: ask.item.name, group: ask.item.group }
        : undefined;

  return (
    <div className="overlay-layer">
      <div
        ref={panel}
        className="overlay keep"
        role="dialog"
        aria-label="Keep"
        onKeyDown={onKeyDown}
      >
        {naming ? (
          <Naming ask={naming} groups={groups} onNew={onNew} onClose={onClose} />
        ) : (
          ask.kind === "moved" && (
            <>
              <h2 className="settings-heading">
                “{ask.item.name}” has a later text in the library
              </h2>
              <p className="keep-note">
                It was kept again after this copy was taken. Nothing has been replaced.
              </p>
              <div className="keep-actions">
                <button type="button" className="text-button" onClick={onClose}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    onReplace(ask.tab);
                    onClose();
                  }}
                >
                  Replace it
                </button>
                <Default onClick={() => setApart(true)}>Keep as a new text</Default>
              </div>
            </>
          )
        )}
      </div>
    </div>
  );
}

// The button Enter presses, which has the keyboard when the panel opens.
function Default({ onClick, children }: { onClick: () => void; children: string }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus(), []);
  return (
    <button ref={button} type="button" className="text-button primary" onClick={onClick}>
      {children}
    </button>
  );
}

type NamingProps = Pick<Props, "groups" | "onNew" | "onClose"> & {
  ask: Extract<KeepAsk, { kind: "name" }>;
};

function Naming({ ask, groups, onNew, onClose }: NamingProps) {
  const [name, setName] = useState(ask.suggested);
  const [group, setGroup] = useState(ask.group ?? "");
  const [known, setKnown] = useState<string[]>([]);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    field.current?.focus();
    field.current?.select();
    groups().then(setKnown, (error: unknown) => console.error("groups not listed", error));
  }, [groups]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    onNew(name, group.trim() || null, ask.text, ask.tab);
    onClose();
  };

  return (
    <form onSubmit={submit}>
      <h2 className="settings-heading">{ask.tab ? "Keep this tab" : "Keep the selection"}</h2>
      <label className="settings-row">
        <span className="settings-label">Name</span>
        <input
          className="settings-field keep-field"
          ref={field}
          spellCheck={false}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label className="settings-row">
        <span className="settings-label">Group</span>
        <input
          className="settings-field keep-field"
          list="keep-groups"
          placeholder="None"
          spellCheck={false}
          value={group}
          onChange={(event) => setGroup(event.target.value)}
        />
      </label>
      <datalist id="keep-groups">
        {known.map((each) => (
          <option key={each} value={each} />
        ))}
      </datalist>
      <div className="keep-actions">
        <button type="button" className="text-button" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="text-button primary" disabled={!name.trim()}>
          Keep
        </button>
      </div>
    </form>
  );
}
