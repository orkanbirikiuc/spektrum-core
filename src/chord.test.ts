import { expect, test } from "vitest";
import { chordFrom, showChord } from "./chord";

const none = { ctrlKey: false, altKey: false, shiftKey: false, metaKey: false };

test("a key press becomes a chord with its modifiers in a fixed order", () => {
  expect(chordFrom({ ...none, altKey: true, shiftKey: true, code: "Space" })).toBe(
    "Alt+Shift+Space",
  );
  expect(
    chordFrom({ ctrlKey: true, altKey: true, shiftKey: true, metaKey: true, code: "KeyK" }),
  ).toBe("Ctrl+Alt+Shift+Super+KeyK");
  expect(chordFrom({ ...none, code: "F5" })).toBe("F5");
});

test("modifiers held alone are not a chord yet", () => {
  expect(chordFrom({ ...none, altKey: true, code: "AltLeft" })).toBeUndefined();
  expect(chordFrom({ ...none, shiftKey: true, code: "ShiftRight" })).toBeUndefined();
  expect(chordFrom({ ...none, metaKey: true, code: "MetaLeft" })).toBeUndefined();
  expect(chordFrom({ ...none, code: "" })).toBeUndefined();
});

test("a chord reads the way each system writes shortcuts", () => {
  expect(showChord("Alt+Shift+Space", true)).toBe("⌥⇧Space");
  expect(showChord("Alt+Shift+Space", false)).toBe("Alt+Shift+Space");
  expect(showChord("Ctrl+Super+KeyK", true)).toBe("⌃⌘K");
  expect(showChord("Ctrl+Super+Digit1", false)).toBe("Ctrl+Win+1");
  expect(showChord("Alt+F5", true)).toBe("⌥F5");
});
