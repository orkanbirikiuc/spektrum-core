import { expect, test } from "vitest";
import {
  bindingsFrom,
  chordsOf,
  commandFor,
  type Pressed,
  refusal,
  showKeys,
  tabFor,
} from "./keys";

const press = (key: string, code: string, held = ""): Pressed => ({
  key,
  code,
  metaKey: held.includes("m"),
  ctrlKey: held.includes("c"),
  altKey: held.includes("a"),
  shiftKey: held.includes("s"),
});
const mac = bindingsFrom({}, true);
const win = bindingsFrom({}, false);

test("the defaults answer on each system", () => {
  expect(commandFor(press("t", "KeyT", "m"), mac, true)).toBe("newTab");
  expect(commandFor(press("T", "KeyT", "ms"), mac, true)).toBe("reopenTab");
  expect(commandFor(press("t", "KeyT", "c"), mac, true)).toBeUndefined();
  expect(commandFor(press("t", "KeyT", "c"), win, false)).toBe("newTab");
  expect(commandFor(press("Tab", "Tab", "c"), mac, true)).toBe("nextTab");
  expect(commandFor(press("Tab", "Tab", "cs"), win, false)).toBe("previousTab");
  expect(commandFor(press("PageDown", "PageDown", "c"), win, false)).toBe("nextTab");
  expect(commandFor(press("}", "BracketRight", "ms"), mac, true)).toBe("nextTab");
  expect(commandFor(press("j", "KeyJ", "ms"), mac, true)).toBe("tasksPage");
  expect(commandFor(press("t", "KeyT"), mac, true)).toBeUndefined();
});

test("a chord follows the character the keyboard gives, as on a Turkish one", () => {
  // The comma has another place there, and the equals sign is Shift and 0.
  expect(commandFor(press(",", "Backslash", "m"), mac, true)).toBe("settings");
  expect(commandFor(press("=", "Digit0", "cs"), win, false)).toBe("larger");
  expect(commandFor(press("0", "Digit0", "c"), win, false)).toBe("defaultSize");
  expect(commandFor(press("+", "Equal", "ms"), mac, true)).toBe("larger");
});

test("where the character says little, the key's place stands in", () => {
  expect(chordsOf(press("å", "KeyA", "ma"), true)[0]).toBe("Mod+Alt+A");
  expect(chordsOf(press("Dead", "KeyE", "ma"), true)).toEqual(["Mod+Alt+E"]);
  expect(chordsOf(press("е", "KeyT", "c"), false)[0]).toBe("Mod+T");
  expect(chordsOf(press("Shift", "ShiftLeft", "s"), true)).toEqual([]);
});

test("a digit goes to a tab by its place, and 9 to the last", () => {
  expect(tabFor(press("1", "Digit1", "m"), true)).toBe(0);
  expect(tabFor(press("9", "Digit9", "c"), false)).toBe(Number.POSITIVE_INFINITY);
  expect(tabFor(press("1", "Digit1"), true)).toBeUndefined();
});

test("the owner's chord takes the place of the defaults", () => {
  const own = bindingsFrom({ nextTab: "Mod+D" }, true);
  expect(commandFor(press("d", "KeyD", "m"), own, true)).toBe("nextTab");
  expect(commandFor(press("Tab", "Tab", "c"), own, true)).toBeUndefined();
});

test("a chord that types, edits, picks a tab or is taken is refused", () => {
  const why = (chord: string) => refusal(chord, "library", mac, true);
  expect(why("A")).toContain("typing");
  expect(why("Shift+A")).toContain("typing");
  expect(why("Mod+C")).toContain("editor");
  expect(why("Mod+3")).toContain("place");
  expect(why("Mod+J")).toContain("Tasks");
  expect(why("Mod+K")).toBeUndefined();
  expect(why("Mod+L")).toBeUndefined();
  expect(why("F5")).toBeUndefined();
});

test("no two defaults are the same chord", () => {
  for (const bindings of [mac, win]) {
    const all = Object.values(bindings).flat();
    expect(new Set(all).size).toBe(all.length);
  }
});

test("a chord reads as each system writes it", () => {
  expect(showKeys("Mod+Shift+T", true)).toBe("⇧⌘T");
  expect(showKeys("Mod+Shift+T", false)).toBe("Ctrl+Shift+T");
  expect(showKeys("Mod++", true)).toBe("⌘+");
  expect(showKeys("Mod++", false)).toBe("Ctrl++");
});
