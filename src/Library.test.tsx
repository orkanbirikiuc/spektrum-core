import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import type { Found } from "./core";
import { Library } from "./Library";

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

const KEPT: Found[] = [
  { id: "env", name: "Environment", group: "Blocks", color: "blue", excerpt: "You are on macOS." },
  { id: "rev", name: "Review request", group: null, color: null, excerpt: "Review the change." },
];

// A library that answers from a fixed list, narrowed by name.
async function open(kept: Found[] = KEPT) {
  const actions = { onInsert: vi.fn(), onCopy: vi.fn(), onOpen: vi.fn(), onClose: vi.fn() };
  const find = vi.fn(async (query: string) =>
    kept.filter((item) => item.name.toLowerCase().includes(query.toLowerCase())),
  );
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => {
    root?.render(<Library find={find} {...actions} />);
  });

  const field = host.querySelector("input") as HTMLInputElement;
  const rows = () => [...host.querySelectorAll(".switcher-name")].map((row) => row.textContent);
  const selected = () => host.querySelector("[data-selected] .switcher-name")?.textContent;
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
  return { ...actions, host, field, rows, selected, press, type };
}

test("it opens with the keyboard in the field and lists the kept texts", async () => {
  const { host, field, rows, selected } = await open();

  expect(document.activeElement).toBe(field);
  expect(rows()).toEqual(["Environment", "Review request"]);
  expect(selected()).toBe("Environment");
  expect(host.querySelector(".library-group")?.textContent).toBe("Blocks");
  expect(host.querySelector(".dot")?.getAttribute("data-color")).toBe("blue");
  expect(host.querySelector(".switcher-excerpt")?.textContent).toBe("You are on macOS.");
});

test("Enter inserts the selected text and closes", async () => {
  const { onInsert, onClose, press } = await open();

  await press("ArrowDown");
  await press("Enter");

  expect(onInsert).toHaveBeenCalledWith("rev", false);
  expect(onClose).toHaveBeenCalledOnce();
});

test("Shift+Enter inserts and stays, with the query ready to be typed over", async () => {
  const { onInsert, onClose, field, press, type } = await open();
  await type("env");

  await press("Enter", { shiftKey: true });

  expect(onInsert).toHaveBeenCalledWith("env", true);
  expect(onClose).not.toHaveBeenCalled();
  expect([field.selectionStart, field.selectionEnd]).toEqual([0, 3]);
});

test("Mod+Enter copies and Alt+Enter opens, and both close", async () => {
  const first = await open();
  await first.press("Enter", { metaKey: true });
  expect(first.onCopy).toHaveBeenCalledWith("env");
  expect(first.onClose).toHaveBeenCalledOnce();
  expect(first.onInsert).not.toHaveBeenCalled();
  act(() => root?.unmount());

  const second = await open();
  await second.press("Enter", { altKey: true });
  expect(second.onOpen).toHaveBeenCalledWith("env");
  expect(second.onClose).toHaveBeenCalledOnce();
});

test("typing narrows the list, and Enter with nothing found does nothing", async () => {
  const { onInsert, onClose, host, rows, press, type } = await open();

  await type("review");
  expect(rows()).toEqual(["Review request"]);

  await type("nothing like it");
  expect(rows()).toEqual([]);
  expect(host.querySelector(".switcher-note")?.textContent).toBe("No kept text holds that.");
  await press("Enter");
  expect(onInsert).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

test("an empty library says how a text is kept", async () => {
  const { host } = await open([]);

  expect(host.querySelector(".switcher-note")?.textContent).toMatch(
    /^Nothing is kept yet\. .+ keeps the tab you are in, or the text you have selected\.$/,
  );
  expect(host.querySelector(".library-foot")).toBeNull();
});

test("Escape and Mod+K close it", async () => {
  const { onClose, press } = await open();

  await press("Escape");
  await press("k", { ctrlKey: true });

  expect(onClose).toHaveBeenCalledTimes(2);
});

test("a press on a row inserts it", async () => {
  const { onInsert, onClose, host } = await open();

  await act(async () => {
    (host.querySelectorAll(".switcher-row")[1] as HTMLElement).click();
  });

  expect(onInsert).toHaveBeenCalledWith("rev", false);
  expect(onClose).toHaveBeenCalledOnce();
});
