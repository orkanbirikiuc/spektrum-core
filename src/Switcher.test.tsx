import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { Switcher } from "./Switcher";
import type { Entry } from "./tabSearch";
import type { Workspace } from "./workspace";

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = () => {};
});

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

const OPEN: Entry[] = [
  { id: "a", title: "alpha" },
  { id: "b", title: "beta" },
];
const CLOSED: Entry[] = [{ id: "c", title: "gamma", closedAt: Date.now() - 3 * 3_600_000 }];

// Five tabs of which the strip shows two.
const TABS = { tabs: [1, 2, 3, 4, 5], shown: ["a", "b"], activeId: "a" };

// A workspace that answers the switcher from fixed lists, narrowed by title.
async function open() {
  const narrowed = (entries: Entry[], query: string) =>
    entries.filter((entry) => entry.title.includes(query));
  const workspace = {
    subscribe: () => () => {},
    getTabs: () => TABS,
    closeTab: vi.fn(async () => {}),
    closeHidden: vi.fn(async () => {}),
    findOpen: (query: string) => narrowed(OPEN, query),
    findClosed: async (query: string) => narrowed(CLOSED, query),
    activate: vi.fn(),
    reopenTab: vi.fn(async () => {}),
  };
  const onClose = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => {
    root?.render(<Switcher workspace={workspace as unknown as Workspace} onClose={onClose} />);
  });

  const field = host.querySelector("input") as HTMLInputElement;
  const rows = () => [...host.querySelectorAll(".switcher-row")].map((row) => row.textContent);
  const selected = () => host.querySelector("[data-selected]")?.textContent;
  const press = (key: string, init: KeyboardEventInit = {}) =>
    act(async () => {
      field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));
    });
  const type = (text: string) =>
    act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setValue?.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  return { workspace, onClose, host, field, rows, selected, press, type };
}

test("it opens with the keyboard in the field and lists open tabs, then closed ones", async () => {
  const { field, rows, selected } = await open();

  expect(document.activeElement).toBe(field);
  expect(rows()).toEqual(["alpha", "beta", "gammaclosed 3 h"]);
  expect(selected()).toBe("alpha");
});

test("arrows move through the rows and wrap, and Enter goes to an open tab", async () => {
  const { workspace, onClose, selected, press } = await open();

  await press("ArrowUp");
  expect(selected()).toBe("gammaclosed 3 h");
  await press("ArrowDown");
  await press("ArrowDown");
  expect(selected()).toBe("beta");
  await press("Enter");

  expect(workspace.activate).toHaveBeenCalledExactlyOnceWith("b");
  expect(workspace.reopenTab).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledOnce();
});

test("typing narrows the list, and Enter on a closed tab reopens it", async () => {
  const { workspace, rows, press, type } = await open();

  await type("gam");
  expect(rows()).toEqual(["gammaclosed 3 h"]);
  await press("Enter");

  expect(workspace.reopenTab).toHaveBeenCalledExactlyOnceWith("c");
  expect(workspace.activate).not.toHaveBeenCalled();
});

test("a query nothing holds says so, and Enter does nothing", async () => {
  const { workspace, onClose, host, rows, press, type } = await open();

  await type("zzz");
  await press("Enter");

  expect(rows()).toEqual([]);
  expect(host.textContent).toContain("No tab holds that.");
  expect(workspace.activate).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

test("Escape, a press elsewhere and the window losing focus all close it", async () => {
  const { onClose, host, press } = await open();

  await press("Escape");
  await act(async () => {
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    window.dispatchEvent(new Event("blur"));
  });
  expect(onClose).toHaveBeenCalledTimes(3);

  await act(async () => {
    host
      .querySelector(".switcher-row")
      ?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  });
  expect(onClose).toHaveBeenCalledTimes(3);
});

test("a click on a row goes there", async () => {
  const { workspace, host } = await open();

  await act(async () => {
    (host.querySelectorAll(".switcher-row")[1] as HTMLElement).click();
  });

  expect(workspace.activate).toHaveBeenCalledExactlyOnceWith("b");
});

test("Mod+Backspace closes an open tab, not a closed one, and the foot closes the rest", async () => {
  const { workspace, host, press } = await open();
  await press("ArrowDown");
  await press("Backspace", { ctrlKey: true });
  await press("ArrowDown");
  await press("Backspace", { ctrlKey: true });
  expect(workspace.closeTab).toHaveBeenCalledExactlyOnceWith("b");

  const foot = host.querySelector(".foot-action") as HTMLElement;
  expect(foot.textContent).toBe("Close the 3 not in the strip");
  await act(async () => foot.click());
  expect(workspace.closeHidden).toHaveBeenCalledOnce();
});
