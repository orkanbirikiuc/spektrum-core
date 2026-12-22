import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, expect, test } from "vitest";
import { App } from "./App";

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = () => {};
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

let root: Root | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  clearMocks();
});

async function open(settings: object = {}) {
  const calls: string[] = [];
  let stored = JSON.stringify(settings);
  mockWindows("main");
  mockIPC(
    (command, payload) => {
      calls.push(command);
      const buffer = { id: "b0", content: "Call the bank\nabout the card", position: 0 };
      switch (command) {
        case "open_session":
          return {
            buffers: [{ ...buffer, view: null, link: null }],
            active: "b0",
            settings: stored,
          };
        case "create_buffer":
          return { id: "b1", content: "", position: 1, view: null, link: null };
        case "save_settings":
          stored = (payload as { settings: string }).settings;
          return null;
        case "sync_status":
          return { stopped: null };
        case "tasks":
        case "task_views":
        case "find_items":
        case "closed_buffers":
          return [];
        default:
          return null;
      }
    },
    { shouldMockEvents: true },
  );
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root?.render(<App />));
  const press = (key: string, init: KeyboardEventInit = {}) =>
    act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }),
      );
    });
  return {
    host,
    press,
    calls,
    mod: (key: string, init: KeyboardEventInit = {}) => press(key, { ctrlKey: true, ...init }),
    summon: () => act(async () => void window.dispatchEvent(new Event("focus"))),
    // Which part of the window has the keyboard.
    keyboard: () => {
      const at = document.activeElement;
      if (at?.closest(".cm-editor")) return "text";
      if (at?.closest(".tasks")) return at.matches(".tasks") ? "tasks" : "a field of the tasks";
      return at?.closest(".overlay") ? "overlay" : "nowhere";
    },
    panel: () => host.querySelector<HTMLElement>(".tasks")?.dataset.panel,
    prefs: () => JSON.parse(stored),
  };
}

test("the tasks open beside the text with the keyboard, and the same keys close them", async () => {
  const { mod, press, panel, keyboard, prefs, summon } = await open();
  expect(keyboard()).toBe("text");

  await mod("j");
  expect([panel(), keyboard()]).toEqual(["side", "tasks"]);
  expect(prefs().tasks.panel).toBe("side");
  await press("Escape");
  expect([panel(), keyboard()]).toEqual(["side", "text"]);
  await mod("j");
  expect(keyboard()).toBe("tasks");

  // Summoned again, typing lands in the text and not in the list's keys.
  await summon();
  expect(keyboard()).toBe("text");
  await mod("j");
  await mod("j");
  expect([panel(), keyboard()]).toEqual([undefined, "text"]);
});

test("on the whole window the tasks keep the keyboard until a tab is asked for", async () => {
  const { mod, press, panel, keyboard, summon, calls } = await open();
  await mod("J", { shiftKey: true });
  expect([panel(), keyboard()]).toEqual(["page", "tasks"]);
  await summon();
  expect(keyboard()).toBe("tasks");
  await mod("p");
  expect(keyboard()).toBe("overlay");
  await mod("p");
  expect(keyboard()).toBe("tasks");

  await press("Escape");
  expect(calls).toContain("hide_window");
  await mod("t");
  expect([panel(), keyboard()]).toEqual([undefined, "text"]);
});

test("a window left on the tasks comes back on them", async () => {
  const { panel, keyboard } = await open({ tasks: { panel: "page", view: "today" } });
  expect([panel(), keyboard()]).toEqual(["page", "tasks"]);
});

test("closing with the keyboard in the tasks closes them and not the tab behind", async () => {
  const { mod, panel, calls } = await open();
  await mod("j");
  await mod("w");
  expect(panel()).toBeUndefined();
  expect(calls).not.toContain("close_buffer");
});

test("a new task can be begun from anywhere, and the owner's own shortcut is the one in force", async () => {
  const { mod, keyboard, panel } = await open({ keys: { addTask: "Mod+E" } });
  await mod("A", { shiftKey: true });
  expect(panel()).toBeUndefined();
  await mod("e");
  expect(keyboard()).toBe("a field of the tasks");
});
