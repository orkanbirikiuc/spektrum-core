// What the library's panels share. No DOM here.

// The colours a kept text can carry, by the names the store keeps.
export const COLORS = ["blue", "green", "amber", "rose", "violet"] as const;

// The colour after this one, and after the last none again.
export function nextColor(color: string | null): string | null {
  return COLORS[COLORS.indexOf(color as (typeof COLORS)[number]) + 1] ?? null;
}

// The library panel's keys as this system writes them.
export function keyNames(mac: boolean) {
  return mac
    ? { enter: "↵", stay: "⇧↵", copy: "⌘↵", open: "⌥↵" }
    : {
        enter: "Enter",
        stay: "Shift+Enter",
        copy: "Ctrl+Enter",
        open: "Alt+Enter",
      };
}

export const KEYS = keyNames(navigator.userAgent.includes("Mac"));
