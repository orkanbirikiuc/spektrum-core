// A keyboard chord as the core registers it, such as "Alt+Shift+Space": the
// modifiers in a fixed order, then the key by its place on the keyboard.

export type Pressed = Pick<KeyboardEvent, "ctrlKey" | "altKey" | "shiftKey" | "metaKey" | "code">;

const MODIFIER_KEYS = /^(Control|Shift|Alt|Meta|OS)(Left|Right)$|^(CapsLock|Fn|FnLock)$/;

// The chord a key press stands for, or undefined while only modifiers are down.
export function chordFrom(event: Pressed): string | undefined {
  if (!event.code || MODIFIER_KEYS.test(event.code)) return undefined;
  const parts: string[] = [];
  if (event.ctrlKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  if (event.metaKey) parts.push("Super");
  return [...parts, event.code].join("+");
}

const MAC_SIGNS: Record<string, string> = { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Super: "⌘" };

// How a chord reads on this system: "⌥⇧Space" on the Mac, "Alt+Shift+Space" on Windows.
export function showChord(chord: string, mac: boolean): string {
  const parts = chord.split("+");
  const key = (parts.pop() ?? "").replace(/^(Key|Digit)(?=.$)/, "");
  if (mac) return `${parts.map((part) => MAC_SIGNS[part] ?? part).join("")}${key}`;
  return [...parts.map((part) => (part === "Super" ? "Win" : part)), key].join("+");
}
