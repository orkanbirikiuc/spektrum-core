import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import type { Summon } from "./core";
import { Settings } from "./Settings";

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

async function open(
  current: Summon = { chord: "Alt+Shift+Space", registered: true },
  change: (chord: string) => Promise<Summon> = async (chord) => ({ chord, registered: true }),
) {
  const onChange = vi.fn(change);
  const onClose = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => {
    root?.render(<Settings read={async () => current} change={onChange} onClose={onClose} />);
  });
  const press = (init: KeyboardEventInit) =>
    act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
    });
  const chord = () => host.querySelector(".chord")?.textContent;
  const problem = () => host.querySelector(".settings-problem")?.textContent;
  const button = () => host.querySelector("button") as HTMLButtonElement;
  return { onChange, onClose, host, press, chord, problem, button };
}

test("it shows the chord in force and takes the keyboard", async () => {
  const { host, chord, problem } = await open();

  expect(chord()).toBe("Alt+Shift+Space");
  expect(problem()).toBeUndefined();
  expect(document.activeElement).toBe(host.querySelector(".settings"));
});

test("Change waits for a chord, ignores modifiers alone, then hands it to the core", async () => {
  const { onChange, press, chord, button } = await open();

  await act(async () => button().click());
  expect(chord()).toBe("Press the new shortcut");
  await press({ key: "Control", code: "ControlLeft", ctrlKey: true });
  expect(onChange).not.toHaveBeenCalled();
  await press({ key: "k", code: "KeyK", ctrlKey: true, altKey: true });

  expect(onChange).toHaveBeenCalledExactlyOnceWith("Ctrl+Alt+KeyK");
  expect(chord()).toBe("Ctrl+Alt+K");
});

test("a chord the system refuses is reported and the old one stays", async () => {
  const { press, chord, problem, button } = await open(undefined, async () => {
    throw "Ctrl+Alt+KeyK is not available: taken";
  });

  await act(async () => button().click());
  await press({ key: "k", code: "KeyK", ctrlKey: true, altKey: true });

  expect(chord()).toBe("Alt+Shift+Space");
  expect(problem()).toBe("Ctrl+Alt+KeyK is not available: taken");
});

test("a chord that could not be registered at launch is said to be taken", async () => {
  const { problem } = await open({ chord: "Alt+Shift+Space", registered: false });

  expect(problem()).toBe("Alt+Shift+Space is taken by another app. Choose another.");
});

test("Escape leaves recording first, then closes, and Enter starts recording", async () => {
  const { onChange, onClose, press, chord } = await open();

  await press({ key: "Enter", code: "Enter" });
  expect(chord()).toBe("Press the new shortcut");
  await press({ key: "Escape", code: "Escape" });
  expect(chord()).toBe("Alt+Shift+Space");
  expect(onClose).not.toHaveBeenCalled();
  await press({ key: "Escape", code: "Escape" });

  expect(onClose).toHaveBeenCalledOnce();
  expect(onChange).not.toHaveBeenCalled();
});
