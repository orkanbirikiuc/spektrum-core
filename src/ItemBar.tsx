import {
  type KeyboardEvent,
  type MouseEvent,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { nextColor } from "./kept";
import type { CopyState, TabItem, Workspace } from "./workspace";

// The keyboard stays in the editor, so a press on a button must not take the focus.
const keepFocus = (event: MouseEvent) => event.preventDefault();

const STANDING: Record<CopyState, string> = {
  kept: "In the library",
  edited: "Edited since it was kept",
  behind: "The library holds a later text",
};

type Props = {
  workspace: Workspace;
  groups: () => Promise<string[]>;
  // How the shortcut that keeps a text reads.
  keepKey: string;
};

// Shown above the text while the tab in front is a working copy: the kept
// text's colour, name and group, how the copy stands to it, and what can be
// done about that.
export function ItemBar({ workspace, groups, keepKey }: Props) {
  const { tabs, activeId } = useSyncExternalStore(workspace.subscribe, workspace.getTabs);
  const item = tabs.find((tab) => tab.id === activeId)?.item;
  if (!item) return null;
  return <Bar key={item.id} item={item} workspace={workspace} groups={groups} keepKey={keepKey} />;
}

function Bar({ item, workspace, groups, keepKey }: Props & { item: TabItem }) {
  const [editing, setEditing] = useState<"name" | "group">();
  const [known, setKnown] = useState<string[]>([]);

  useEffect(() => {
    if (editing !== "group") return;
    groups().then(setKnown, (error: unknown) => console.error("groups not listed", error));
  }, [editing, groups]);

  const done = () => {
    setEditing(undefined);
    workspace.focus();
  };

  const commit = (value: string) => {
    const text = value.trim();
    if (editing === "name" && text && text !== item.name) {
      void workspace.describeItem(item.id, { name: text });
    } else if (editing === "group" && text !== (item.group ?? "")) {
      void workspace.describeItem(item.id, { group: text || null });
    }
    done();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") commit(event.currentTarget.value);
    else if (event.key === "Escape") done();
    else return;
    event.preventDefault();
  };

  const field = (label: string, value: string) => (
    <input
      className="settings-field itembar-field"
      aria-label={label}
      list={editing === "group" ? "itembar-groups" : undefined}
      spellCheck={false}
      defaultValue={value}
      // biome-ignore lint/a11y/noAutofocus: the field appears because its label was pressed
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => commit(event.currentTarget.value)}
      onKeyDown={onKeyDown}
    />
  );

  return (
    <div className="itembar">
      <button
        type="button"
        className="itembar-dot"
        aria-label="Change the colour"
        title="Change the colour"
        tabIndex={-1}
        onMouseDown={keepFocus}
        onClick={() => void workspace.describeItem(item.id, { color: nextColor(item.color) })}
      >
        <span className="dot" data-color={item.color ?? undefined} />
      </button>
      {editing === "name" ? (
        field("Name", item.name)
      ) : (
        <button
          type="button"
          className="itembar-name"
          title="Rename"
          tabIndex={-1}
          onClick={() => setEditing("name")}
        >
          {item.name}
        </button>
      )}
      {editing === "group" ? (
        field("Group", item.group ?? "")
      ) : (
        <button
          type="button"
          className="itembar-group"
          title="Change the group"
          tabIndex={-1}
          data-empty={item.group === null || undefined}
          onClick={() => setEditing("group")}
        >
          {item.group ?? "No group"}
        </button>
      )}
      <datalist id="itembar-groups">
        {known.map((each) => (
          <option key={each} value={each} />
        ))}
      </datalist>
      <span className="itembar-standing">{STANDING[item.state]}</span>
      {item.state === "behind" && (
        <button
          type="button"
          className="find-action"
          title="Replace this tab's text with the library's. Undo brings it back."
          tabIndex={-1}
          onMouseDown={keepFocus}
          onClick={() => workspace.takeKept()}
        >
          Take it
        </button>
      )}
      {item.state !== "kept" && (
        <button
          type="button"
          className="find-action"
          tabIndex={-1}
          onMouseDown={keepFocus}
          onClick={() => workspace.keepTab()}
        >
          <kbd>{keepKey}</kbd>Keep
        </button>
      )}
      <button
        type="button"
        className="find-action"
        title="Take it out of the library. The text stays in this tab."
        tabIndex={-1}
        onMouseDown={keepFocus}
        onClick={() => void workspace.removeItem(item.id)}
      >
        Remove
      </button>
    </div>
  );
}
