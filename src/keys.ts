// The app's shortcuts: what they are, how a key press is matched to one, and
// how one reads. No DOM here. A chord is written "Mod+Shift+T", where Mod is
// Cmd on the Mac and Ctrl on Windows. The key is the character the owner's
// keyboard gives, so a chord follows the layout. Escape and the editor's own
// keys are not here (src/editor/extensions.ts), nor is the chord that summons
// the window, which the core registers with the system.

export const COMMANDS = {
  newTab: { label: "New tab", keys: ["Mod+T"] },
  closeTab: { label: "Close the tab", keys: ["Mod+W"] },
  reopenTab: { label: "Reopen the last closed tab", keys: ["Mod+Shift+T"] },
  nextTab: { label: "Next tab", keys: ["Ctrl+Tab"], mac: ["Mod+}"], win: ["Ctrl+PageDown"] },
  previousTab: {
    label: "Previous tab",
    keys: ["Ctrl+Shift+Tab"],
    mac: ["Mod+{"],
    win: ["Ctrl+PageUp"],
  },
  switcher: { label: "Find a tab", keys: ["Mod+P"] },
  tasks: { label: "Tasks beside the text", keys: ["Mod+J"] },
  tasksPage: { label: "Tasks on the whole window", keys: ["Mod+Shift+J"] },
  addTask: { label: "Add a task, from the selection", keys: ["Mod+Shift+A"] },
  library: { label: "Library", keys: ["Mod+K"] },
  keep: { label: "Keep in the library", keys: ["Mod+S"] },
  copyHide: { label: "Copy and hide", keys: ["Mod+Shift+C"] },
  settings: { label: "Settings", keys: ["Mod+,"] },
  larger: { label: "Larger text", keys: ["Mod+=", "Mod++"] },
  smaller: { label: "Smaller text", keys: ["Mod+-"] },
  defaultSize: { label: "Default text size", keys: ["Mod+0"] },
} satisfies Record<string, { label: string; keys: string[]; mac?: string[]; win?: string[] }>;

export type Command = keyof typeof COMMANDS;
export const COMMAND_NAMES = Object.keys(COMMANDS) as Command[];
// The owner's own chords. A command that is not named keeps its defaults.
export type OwnKeys = Partial<Record<Command, string>>;
export type Bindings = Record<Command, string[]>;

export type Pressed = Pick<
  KeyboardEvent,
  "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey"
>;

export const MAC = navigator.userAgent.includes("Mac");

export function bindingsFrom(own: OwnKeys, mac = MAC): Bindings {
  const bound = (name: Command) => {
    const mine = own[name];
    if (mine) return [mine];
    const command: { keys: string[]; mac?: string[]; win?: string[] } = COMMANDS[name];
    return [...command.keys, ...((mac ? command.mac : command.win) ?? [])].map((chord) =>
      mac ? chord : chord.replace(/^Ctrl\+/, "Mod+"),
    );
  };
  return Object.fromEntries(COMMAND_NAMES.map((name) => [name, bound(name)])) as Bindings;
}

const MODIFIER = /^(Control|Shift|Alt|AltGraph|Meta|OS|CapsLock|Fn|Process|Unidentified)$/;

// The key as its place on the keyboard names it, for letters and digits only.
function placed(code: string): string | undefined {
  return /^(?:Key([A-Z])|Digit(\d))$/.exec(code)?.slice(1).find(Boolean);
}

// The ways a key press can be written, the likeliest first. Shift is left out
// where it is what makes the character, as with "+" and "}". Where the
// character says little, because Alt or another script changed it, the key's
// place stands in for it.
export function chordsOf(event: Pressed, mac = MAC): string[] {
  const { key } = event;
  if (!key || MODIFIER.test(key)) return [];
  const modifiers = (shift: boolean) =>
    [
      (mac ? event.metaKey : event.ctrlKey) && "Mod",
      mac && event.ctrlKey && "Ctrl",
      event.altKey && "Alt",
      shift && event.shiftKey && "Shift",
      !mac && event.metaKey && "Super",
    ].filter(Boolean);
  const chord = (name: string, shift = true) => [...modifiers(shift), name].join("+");
  const place = placed(event.code);
  const byPlace = place ? [chord(place)] : [];
  if (/^[a-z0-9]$/i.test(key) && !event.altKey) return [chord(key.toUpperCase())];
  if (key === " ") return [chord("Space")];
  if (key === "Dead") return byPlace;
  return key.length > 1 ? [chord(key)] : [...byPlace, chord(key, false)];
}

export function commandFor(event: Pressed, bindings: Bindings, mac = MAC): Command | undefined {
  for (const chord of chordsOf(event, mac)) {
    const name = COMMAND_NAMES.find((each) => bindings[each].includes(chord));
    if (name) return name;
  }
  return undefined;
}

// Which tab Mod and a digit asks for: 0 for the first, and past any for the last.
export function tabFor(event: Pressed, mac = MAC): number | undefined {
  const digit = /^Mod\+([1-9])$/.exec(chordsOf(event, mac)[0] ?? "")?.[1];
  if (!digit) return undefined;
  return digit === "9" ? Number.POSITIVE_INFINITY : Number(digit) - 1;
}

// Keys the editor needs, which no command may take.
const EDITING = new Set(
  ["A", "C", "V", "X", "Z", "Shift+Z", "Y", "F", "G", "Shift+G"].map((key) => `Mod+${key}`),
);

// Why a chord cannot be given to a command, or undefined when it can.
export function refusal(
  chord: string,
  command: Command,
  bindings: Bindings,
  mac = MAC,
): string | undefined {
  const shown = showKeys(chord, mac);
  if (!/^(Mod|Ctrl|Alt|Super)\+/.test(chord) && !/^(Shift\+)?F\d+$/.test(chord)) {
    return `${shown} is needed for typing. Hold ${mac ? "⌘, ⌃ or ⌥" : "Ctrl or Alt"} as well.`;
  }
  if (EDITING.has(chord)) return `${shown} belongs to the editor.`;
  if (/^Mod\+[1-9]$/.test(chord)) return `${shown} goes to a tab by its place.`;
  const other = COMMAND_NAMES.find((each) => each !== command && bindings[each].includes(chord));
  return other && `${shown} is taken by “${COMMANDS[other].label}”.`;
}

const SIGNS: Record<string, string> = { Mod: "⌘", Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Super: "⊞" };
const NAMED: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  PageUp: "Page Up",
  PageDown: "Page Down",
  Backspace: MAC ? "⌫" : "Backspace",
  Enter: MAC ? "↵" : "Enter",
};

// How a chord reads on this system: "⇧⌘T" on the Mac, "Ctrl+Shift+T" on Windows.
export function showKeys(chord: string, mac = MAC): string {
  const parts = chord.endsWith("++") ? [...chord.slice(0, -2).split("+"), "+"] : chord.split("+");
  const key = parts.pop() ?? "";
  const name = NAMED[key] ?? key;
  if (!mac) {
    const word: Record<string, string> = { Mod: "Ctrl", Super: "Win" };
    return [...parts.map((part) => word[part] ?? part), name].join("+");
  }
  const order = ["Ctrl", "Alt", "Shift", "Mod"];
  parts.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return parts.map((part) => SIGNS[part] ?? part).join("") + name;
}
