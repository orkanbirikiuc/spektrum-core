import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import type { Summon } from "./core";
import { bindingsFrom } from "./keys";
import { DEFAULT_PREFS, type Prefs } from "./prefs";
import { Settings } from "./Settings";
import type { SyncApi } from "./SyncSettings";

const UNCONNECTED = {
  url: null,
  device: null,
  last: null,
  error: null,
  stopped: null,
  held: 0,
  refused: 0,
};
const SYNC: SyncApi = {
  status: async () => UNCONNECTED,
  connect: async () => ({ result: "connected", status: UNCONNECTED }),
  disconnect: async () => UNCONNECTED,
  now: async () => {},
  goOn: async () => UNCONNECTED,
  onChanged: () => () => {},
};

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
  const onCopy = vi.fn(async (_text: string) => {});
  const read = async () => current;
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  // The panel shows what it is given, as the app does: a change comes back as a prop.
  let prefs: Prefs = DEFAULT_PREFS;
  const onPrefs = vi.fn((next: Prefs) => {
    prefs = next;
    render();
  });
  const render = () =>
    root?.render(
      <Settings
        read={read}
        change={onChange}
        prefs={prefs}
        onPrefs={onPrefs}
        bindings={bindingsFrom(prefs.keys)}
        sync={SYNC}
        program={async () => "/Applications/spektrum.app/Contents/MacOS/spektrum"}
        onCopy={onCopy}
        onClose={onClose}
      />,
    );
  await act(async () => render());
  const press = (init: KeyboardEventInit) =>
    act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
    });
  const chord = () => host.querySelector(".chord")?.textContent;
  const problem = () => host.querySelector(".settings-problem")?.textContent;
  const button = () => host.querySelector(".text-button") as HTMLButtonElement;
  const click = (label: string) =>
    act(async () => {
      const buttons = [...host.querySelectorAll("button")];
      buttons.find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label)?.click();
    });
  const field = () => host.querySelector(".settings-field") as HTMLInputElement;
  const type = (text: string) =>
    act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setValue?.call(field(), text);
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
  const pressed = () =>
    [...(host.querySelector(".segments")?.querySelectorAll("[aria-pressed=true]") ?? [])].map(
      (b) => b.textContent,
    );
  return {
    onChange,
    onClose,
    onCopy,
    onPrefs,
    host,
    press,
    chord,
    problem,
    button,
    click,
    field,
    type,
    pressed,
    size: () => host.querySelector(".settings-value")?.textContent,
  };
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

test("a font is picked from the three families or named, and the change is handed on at once", async () => {
  const { onPrefs, click, type, field, pressed } = await open();
  expect(pressed()).toEqual(["Mono"]);

  await click("Serif");
  expect(onPrefs).toHaveBeenLastCalledWith({ ...DEFAULT_PREFS, font: "serif" });
  expect(pressed()).toEqual(["Serif"]);

  await type('JetBrains Mono";');
  expect(onPrefs).toHaveBeenLastCalledWith({ ...DEFAULT_PREFS, font: "JetBrains Mono" });
  expect(field().value).toBe("JetBrains Mono");
  expect(pressed()).toEqual([]);

  await type("");
  expect(onPrefs).toHaveBeenLastCalledWith(DEFAULT_PREFS);
});

test("the size steps by one and stops at its bounds", async () => {
  const { onPrefs, click, size, host } = await open();

  await click("Larger text");
  await click("Larger text");
  expect(size()).toBe("15");
  for (let step = 0; step < 10; step++) await click("Smaller text");

  expect(size()).toBe("10");
  expect(onPrefs).toHaveBeenLastCalledWith({ ...DEFAULT_PREFS, size: 10 });
  expect(host.querySelector<HTMLButtonElement>("[aria-label='Smaller text']")?.disabled).toBe(true);
});

test("keys typed into the font field stay there, and keys from elsewhere go nowhere", async () => {
  const { onClose, field, chord } = await open();
  const typed = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  const stray = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });

  await act(async () => {
    field().dispatchEvent(typed);
    document.body.dispatchEvent(stray);
  });

  expect(typed.defaultPrevented).toBe(false);
  expect(stray.defaultPrevented).toBe(true);
  expect(chord()).toBe("Alt+Shift+Space");
  expect(onClose).not.toHaveBeenCalled();
});

test("the sync section opens beside the general one, and Enter there records no chord", async () => {
  const { host, press, click, chord } = await open();

  await click("Sync");
  expect(host.querySelector("h2")?.textContent).toBe("Sync");
  expect(host.querySelector(".chord")).toBeNull();
  expect(host.querySelectorAll("input")).toHaveLength(2);
  await press({ key: "Enter" });

  await click("General");
  expect(chord()).toBe("Alt+Shift+Space");
});

test("a shortcut is changed, refused when another command has it, and set back", async () => {
  const { host, press, click, onPrefs } = await open();
  const row = () => host.querySelector("[data-command=library]") as HTMLElement;
  const chord = () => row().querySelector(".chord") as HTMLButtonElement;
  await click("Shortcuts");
  expect(chord().textContent).toBe("Ctrl+K");

  await act(async () => chord().click());
  await press({ key: "p", code: "KeyP", ctrlKey: true });
  expect(host.querySelector(".settings-problem")?.textContent).toContain("Find a tab");
  expect(onPrefs).not.toHaveBeenCalled();

  await act(async () => chord().click());
  await press({ key: "l", code: "KeyL", ctrlKey: true });
  expect(onPrefs).toHaveBeenLastCalledWith({ ...DEFAULT_PREFS, keys: { library: "Mod+L" } });
  expect(chord().textContent).toBe("Ctrl+L");

  await click("Default");
  expect(onPrefs).toHaveBeenLastCalledWith(DEFAULT_PREFS);
});

test("the tabs are laid out as picked, and only the recent ones have a number", async () => {
  const { host, click, onPrefs } = await open();
  await click("More tabs");
  expect(onPrefs).toHaveBeenLastCalledWith({ ...DEFAULT_PREFS, tabLimit: 7 });
  await click("Lines");
  expect(onPrefs).toHaveBeenLastCalledWith({ ...DEFAULT_PREFS, tabLimit: 7, tabs: "lines" });
  expect(host.querySelector("[aria-label='More tabs']")).toBeNull();
});

test("the agents section gives the command that connects one", async () => {
  const { host, click, onCopy } = await open();
  await click("Agents");
  const command = host.querySelector("code")?.textContent;
  expect(command).toContain('-- "/Applications/spektrum.app/Contents/MacOS/spektrum" mcp --as');
  await click("Copy");
  expect(onCopy).toHaveBeenCalledExactlyOnceWith(command);
  expect(host.textContent).toContain("Copied");
});
