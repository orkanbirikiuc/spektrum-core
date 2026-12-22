import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Task } from "../core";
import { showKeys } from "../keys";
import type { TasksPanel } from "../prefs";
import { FIXED, listed, type TaskBoard } from "./board";
import { dayOf, matches, parse, showDay, write } from "./query";

// The keyboard asked for the panel, `n` counting the times. With `capture`
// for a new task, begun with what was selected in the text.
export type TasksCall = { n: number; capture?: { title: string; note: string } };

type Props = {
  board: TaskBoard;
  panel: Exclude<TasksPanel, "closed">;
  // The view in front, by its id.
  view: string;
  onView: (id: string) => void;
  call: TasksCall;
  root: RefObject<HTMLElement | null>;
  // Escape in the list.
  onLeave: () => void;
  onPanel: (panel: TasksPanel) => void;
  // Puts a task's text where the cursor is.
  onInsert: (text: string) => void;
  onNotice: (message: string) => void;
};

const isField = (target: EventTarget) =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

// What a task says when it leaves the list for the text.
const asText = (task: Task) => (task.note ? `${task.title}\n\n${task.note}` : task.title);

// The tasks, beside the text or on the whole window. The list has the
// keyboard and single letters act on the task that is selected. A field has it
// while something is typed, and Escape gives it back to the list.
export function Tasks(props: Props) {
  const { board, panel, view: viewId, onView, call, root, onLeave, onPanel, onInsert } = props;
  const { tasks, views, problem } = useSyncExternalStore(board.subscribe, board.get);
  const [typed, setTyped] = useState("");
  // The note of a task begun from a selection of several lines.
  const [note, setNote] = useState("");
  // Undefined while the list is not narrowed.
  const [filter, setFilter] = useState<string>();
  const [selected, setSelected] = useState<{ id?: string; at: number }>({ at: 0 });
  const [editing, setEditing] = useState<string>();
  // The task a comment is being written on.
  const [commenting, setCommenting] = useState<string>();
  // The view being named: an id, or null for a new one.
  const [naming, setNaming] = useState<string | null>();
  const [all, setAll] = useState(false);
  const [today, setToday] = useState(() => dayOf(new Date()));
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const view = views.find((each) => each.id === viewId) ?? views[0] ?? FIXED[0];
  const terms = useMemo(() => parse(view?.query ?? "", today), [view?.query, today]);
  const { open, done, earlier } = useMemo(() => {
    const narrowed = filter?.trim() ? parse(filter, today) : undefined;
    const found = narrowed ? (tasks ?? []).filter((task) => matches(task, narrowed)) : tasks;
    return listed(found ?? [], terms, today, all);
  }, [tasks, terms, filter, today, all]);
  const rows = [...open, ...done];
  const found = rows.findIndex((task) => task.id === selected.id);
  const at = found === -1 ? Math.min(selected.at, rows.length - 1) : found;
  const current = rows[at];

  // The day turns while the window is hidden.
  useEffect(() => {
    const turn = () => setToday(dayOf(new Date()));
    window.addEventListener("focus", turn);
    return () => window.removeEventListener("focus", turn);
  }, []);

  useEffect(() => {
    if (call.capture) {
      setTyped(call.capture.title);
      setNote(call.capture.note);
      setEditing(undefined);
      field.current?.focus();
    } else if (call.n > 0) {
      root.current?.focus();
    }
  }, [call, root]);

  useLayoutEffect(() => {
    list.current?.querySelectorAll("[data-task]")[at]?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const focusList = () => root.current?.focus();
  const select = (index: number) => {
    const to = Math.min(Math.max(index, 0), rows.length - 1);
    setSelected({ id: rows[to]?.id, at: to });
  };

  const add = async () => {
    if (!typed.trim()) return focusList();
    const [text, more] = [typed, note];
    setTyped("");
    setNote("");
    const task = await board.add(text, terms, more);
    if (task) {
      setSelected({ id: task.id, at });
      if (!matches(task, terms)) props.onNotice(`Added. It is not in “${view?.name}”.`);
    } else {
      // What could not be added is not lost, unless something else is typed by now.
      setTyped((now) => now || text);
      setNote((now) => now || more);
    }
  };

  const toggle = (task: Task) => {
    const finished = task.state === "done";
    // The next task takes the selection, since this one leaves its place.
    if (!finished && task.id === current?.id) {
      const next = open[at + 1] ?? open[at - 1];
      if (next) setSelected({ id: next.id, at });
    }
    void board.change(task.id, { state: finished ? "open" : "done" });
  };

  const stepView = (by: number) => {
    const index = views.findIndex((each) => each.id === view?.id);
    const next = views[(index + by + views.length) % views.length];
    if (next) onView(next.id);
  };

  // What a plain key does in the list. False leaves the key alone.
  const act = (event: KeyboardEvent): boolean => {
    const { key } = event;
    if (event.altKey && (key === "ArrowUp" || key === "ArrowDown")) {
      const down = key === "ArrowDown";
      const beside = open[at + (down ? 1 : -1)];
      if (current && current.state !== "done" && beside) {
        void board.place(current.id, beside.id, down);
      }
      return true;
    }
    if (event.altKey) return false;
    const digit = /^[1-9]$/.test(key) ? views[Number(key) - 1] : undefined;
    if (digit) {
      onView(digit.id);
      return true;
    }
    switch (key) {
      case "ArrowDown":
      case "j":
        select(at + 1);
        return true;
      case "ArrowUp":
      case "k":
        select(at - 1);
        return true;
      case "Home":
        select(0);
        return true;
      case "End":
        select(rows.length - 1);
        return true;
      case "ArrowRight":
        stepView(1);
        return true;
      case "ArrowLeft":
        stepView(-1);
        return true;
      case "n":
        field.current?.focus();
        return true;
      case "/":
        setFilter(filter ?? "");
        return true;
      case "v":
        setNaming(null);
        return true;
      case "V":
        if (view && !FIXED.some((each) => each.id === view.id)) setNaming(view.id);
        return true;
      case "h":
        setAll(!all);
        return true;
      case "Escape":
        if (filter !== undefined) setFilter(undefined);
        else onLeave();
        return true;
    }
    if (!current) return false;
    switch (key) {
      case " ":
        toggle(current);
        return true;
      case "Enter":
      case "e":
        setEditing(current.id);
        return true;
      case "c":
        setCommenting(current.id);
        return true;
      case "s":
        void board.change(current.id, { state: current.state === "doing" ? "open" : "doing" });
        return true;
      case "t":
        void board.change(current.id, { day: current.day === today ? null : today });
        return true;
      case "i":
        onInsert(asText(current));
        return true;
      case "Backspace":
      case "Delete":
        void board.remove(current.id);
        props.onNotice(`Removed. ${showKeys("Mod+Z")} brings it back.`);
        return true;
    }
    return false;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing || isField(event.target)) return;
    if (event.metaKey || event.ctrlKey) {
      if (event.key.toLowerCase() !== "z" || event.shiftKey) return;
      void board.undo().then((task) => task && setSelected({ id: task.id, at }));
    } else if (!act(event)) {
      return;
    }
    event.preventDefault();
  };

  // A press anywhere but in a field leaves the keyboard with the list.
  const onMouseDown = (event: MouseEvent) => {
    if (isField(event.target)) return;
    event.preventDefault();
    focusList();
  };

  // Enter and Escape in a one-line field.
  const inField = (enter: () => void, leave: () => void) => (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") enter();
    else if (event.key === "Escape") leave();
    else return;
    event.preventDefault();
  };

  const row = (task: Task) =>
    task.id === editing ? (
      <Editing
        key={task.id}
        task={task}
        today={today}
        onSave={(text, more) => void board.rewrite(task, text, more)}
        onClose={(back) => {
          setEditing(undefined);
          if (back) focusList();
        }}
      />
    ) : (
      <Row
        key={task.id}
        task={task}
        today={today}
        selected={task.id === current?.id}
        onSelect={() => setSelected({ id: task.id, at: rows.indexOf(task) })}
        onToggle={() => toggle(task)}
        onEdit={() => setEditing(task.id)}
        commenting={task.id === commenting}
        onComment={(text, back) => {
          void board.comment(task.id, text);
          setCommenting(undefined);
          if (back) focusList();
        }}
      />
    );

  const page = panel === "page";
  const own = views.find((each) => each.id === naming);
  return (
    <section
      ref={root}
      className="tasks"
      data-panel={panel}
      aria-label="Tasks"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onMouseDown={onMouseDown}
    >
      <div className="tasks-column">
        <nav className="tasks-views" aria-label="Views">
          <div className="tasks-view-list">
            {views.map((each) => (
              <button
                key={each.id}
                type="button"
                tabIndex={-1}
                className="tasks-view"
                title={each.query || "Every task"}
                aria-pressed={each.id === view?.id}
                onClick={() => {
                  const mine = !FIXED.some((fixed) => fixed.id === each.id);
                  if (each.id === view?.id && mine) setNaming(each.id);
                  else onView(each.id);
                }}
              >
                {each.name}
              </button>
            ))}
            <button
              type="button"
              tabIndex={-1}
              className="tasks-view"
              aria-label="New view"
              title="New view"
              onClick={() => setNaming(null)}
            >
              +
            </button>
          </div>
          <button
            type="button"
            tabIndex={-1}
            className="icon-button tasks-size"
            aria-label={page ? "Beside the text" : "Whole window"}
            title={page ? "Beside the text" : "Whole window"}
            onClick={() => onPanel(page ? "side" : "page")}
          >
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path
                d={page ? "M2 2.5h8v7H2zM7 2.5v7" : "M7 2h3v3M5 10H2V7M10 2L6.8 5.2M2 10l3.2-3.2"}
              />
            </svg>
          </button>
          <button
            type="button"
            tabIndex={-1}
            className="icon-button tasks-size"
            aria-label="Close the tasks"
            onClick={() => onPanel("closed")}
          >
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d="M3 3l6 6M9 3l-6 6" />
            </svg>
          </button>
        </nav>

        {naming !== undefined && (
          <Naming
            key={naming ?? "new"}
            text={own ? `${own.name === own.query ? "" : own.name} ${own.query}`.trim() : ""}
            onSave={(text) =>
              void board.saveView(naming, text).then((saved) => saved && onView(saved.id))
            }
            onRemove={
              own &&
              (() => {
                void board.removeView(own.id);
                onView("all");
              })
            }
            onClose={(back) => {
              setNaming(undefined);
              if (back) focusList();
            }}
          />
        )}

        <input
          ref={field}
          className="tasks-field"
          aria-label="Add a task"
          placeholder="Add a task  #tag  @who  !today"
          spellCheck={false}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            if (!event.target.value) setNote("");
          }}
          onKeyDown={inField(() => void add(), focusList)}
        />
        {note && (
          <div className="tasks-hint">With the {note.split("\n").length} lines you selected</div>
        )}
        {filter !== undefined && (
          <input
            className="tasks-field"
            aria-label="Filter the tasks"
            placeholder="Filter: words, #tag, @who, -#tag"
            spellCheck={false}
            // biome-ignore lint/a11y/noAutofocus: the field appears because its key was pressed
            autoFocus
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value);
              setSelected({ at: 0 });
            }}
            onKeyDown={inField(focusList, () => {
              setFilter(undefined);
              focusList();
            })}
          />
        )}
        {problem && <div className="tasks-hint problem">{problem}</div>}

        <div ref={list} className="tasks-list">
          {open.map(row)}
          {tasks && open.length === 0 && (
            <div className="tasks-empty">
              {filter?.trim()
                ? "Nothing to do holds that."
                : done.length > 0
                  ? "All done here."
                  : `Nothing to do here. Press N to add a task.`}
            </div>
          )}
          {(done.length > 0 || earlier > 0) && (
            <div className="tasks-done">
              <span>{all ? "Done" : "Done today"}</span>
              {(earlier > 0 || all) && (
                <button type="button" tabIndex={-1} onClick={() => setAll(!all)}>
                  {all ? "Only today's" : `${earlier} earlier`}
                </button>
              )}
            </div>
          )}
          {done.map(row)}
        </div>

        <div className="library-foot tasks-foot">
          {[
            ["N", "New"],
            ["Space", "Done"],
            [showKeys("Enter"), "Edit"],
            ["S", "Start"],
            ["T", "Today"],
            ["C", "Comment"],
            ["I", "Into the text"],
            [showKeys("Alt+ArrowUp"), "Move"],
            ["1–9", "View"],
            ["V", "New view"],
            ["/", "Filter"],
          ].map(([key, label]) => (
            <span key={label}>
              <kbd>{key}</kbd>
              {label}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}

type RowProps = {
  task: Task;
  today: string;
  selected: boolean;
  onSelect: () => void;
  onToggle: () => void;
  onEdit: () => void;
  commenting: boolean;
  // What was written, and whether the keyboard goes back to the list.
  onComment: (text: string, back: boolean) => void;
};

function Row(props: RowProps) {
  const { task, today, selected, onSelect, onToggle, onEdit, commenting, onComment } = props;
  const finished = task.state === "done";
  const said = task.comments.length;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the panel around it has the keyboard and acts on the selected row
    <div
      className="task"
      data-task={task.id}
      data-state={task.state}
      data-selected={selected || undefined}
      onMouseDown={onSelect}
      onDoubleClick={onEdit}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: the mark has a third state and is drawn */}
      <button
        type="button"
        role="checkbox"
        aria-checked={finished}
        aria-label={task.title}
        tabIndex={-1}
        className="task-mark"
        onClick={onToggle}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="8" cy="8" r="6.25" />
          {finished && <path d="M5.2 8.2l2 2 3.6-4" />}
          {task.state === "doing" && <circle className="task-doing" cx="8" cy="8" r="3" />}
        </svg>
      </button>
      <span className="task-text">
        <span className="task-title">{task.title}</span>
        {selected && task.note && <span className="task-note">{task.note}</span>}
        {(task.tags.length > 0 ||
          task.by ||
          task.who ||
          (task.day && !finished) ||
          task.note ||
          said > 0) && (
          <span className="task-about">
            {task.day && !finished && (
              <span data-late={task.day < today || undefined}>{showDay(task.day, today)}</span>
            )}
            {task.tags.map((tag) => (
              <span key={tag}>#{tag}</span>
            ))}
            {task.who && <span className="task-who">@{task.who}</span>}
            {task.by && task.by !== task.who && <span>by @{task.by}</span>}
            {task.note && !selected && <span>note</span>}
            {said > 0 && !selected && <span>{said === 1 ? "1 comment" : `${said} comments`}</span>}
          </span>
        )}
        {selected &&
          task.comments.map((comment) => (
            <span key={comment.id} className="task-comment">
              <span className={comment.by ? "task-who" : undefined}>
                {comment.by ? `@${comment.by}` : "You"}
              </span>{" "}
              {comment.text}
            </span>
          ))}
        {commenting && <Commenting onDone={onComment} />}
      </span>
    </div>
  );
}

// Enter and leaving keep what was written. Escape does too: nothing typed is lost.
function Commenting({ onDone }: { onDone: (text: string, back: boolean) => void }) {
  const [text, setText] = useState("");
  // Going back to the list takes the focus from here, which must not say it twice.
  const said = useRef(false);
  const done = (back: boolean) => {
    if (said.current) return;
    said.current = true;
    onDone(text, back);
  };
  return (
    <input
      className="tasks-field task-commenting"
      aria-label="Comment"
      placeholder="Comment"
      spellCheck={false}
      // biome-ignore lint/a11y/noAutofocus: the owner asked to comment on this task
      autoFocus
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => done(false)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.preventDefault();
        done(true);
      }}
    />
  );
}

type EditingProps = {
  task: Task;
  today: string;
  onSave: (text: string, note: string) => void;
  // `back` when the keyboard should go back to the list.
  onClose: (back: boolean) => void;
};

// Leaving always saves, by whichever way. Undo takes it back.
function Editing({ task, today, onSave, onClose }: EditingProps) {
  const [text, setText] = useState(() => write(task, today));
  const [note, setNote] = useState(task.note);
  const save = () => {
    // Nothing typed is nothing said, even if sync changed the task meanwhile.
    if (text !== write(task, today) || note !== task.note) onSave(text, note);
  };
  const onBlur = (event: FocusEvent<HTMLElement>) => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    save();
    onClose(false);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const line = event.target instanceof HTMLInputElement;
    const enter = event.key === "Enter" && (line || event.metaKey || event.ctrlKey);
    if (!enter && event.key !== "Escape") return;
    event.preventDefault();
    // The list takes the keyboard, and losing it here saves.
    onClose(true);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it hears its own two fields
    <div className="task task-editing" data-task={task.id} onBlur={onBlur} onKeyDown={onKeyDown}>
      <input
        className="tasks-field"
        aria-label="Title"
        spellCheck={false}
        // biome-ignore lint/a11y/noAutofocus: the owner asked to edit this task
        autoFocus
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <textarea
        className="tasks-field"
        aria-label="Note"
        placeholder="Note"
        rows={Math.min(Math.max(note.split("\n").length, 2), 12)}
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
    </div>
  );
}

type NamingProps = {
  text: string;
  onSave: (text: string) => void;
  onRemove?: () => void;
  onClose: (back: boolean) => void;
};

function Naming({ text: first, onSave, onRemove, onClose }: NamingProps) {
  const [text, setText] = useState(first);
  return (
    <div className="tasks-naming">
      <input
        className="tasks-field"
        aria-label="A view's name and what it shows"
        placeholder="Name and what it shows: Day job #work"
        spellCheck={false}
        // biome-ignore lint/a11y/noAutofocus: the owner asked for this field
        autoFocus
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && text.trim()) onSave(text);
          else if (event.key !== "Escape" && event.key !== "Enter") return;
          event.preventDefault();
          onClose(true);
        }}
      />
      {onRemove && (
        <button
          type="button"
          tabIndex={-1}
          className="foot-action"
          title="Remove this view. Its tasks stay."
          onClick={() => {
            onRemove();
            onClose(true);
          }}
        >
          Remove
        </button>
      )}
    </div>
  );
}
