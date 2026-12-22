// How the text in the editor looks. These are the interface's own settings:
// the core keeps them as text it does not read, and they reach the page as
// design tokens, so nothing else has to know a setting exists.

// `font` is one of FONTS, or the name of a font installed on this machine.
export type Appearance = { font: string; size: number };

export const FONTS = ["mono", "sans", "serif"] as const;
export const SIZES = { min: 10, max: 28 };
export const DEFAULT: Appearance = { font: "mono", size: 13 };

const TOKEN: Record<string, string> = {
  mono: "var(--font-mono)",
  sans: "var(--font-ui)",
  serif: "var(--font-serif)",
};

// A font's name as it may stand in a style: letters, digits, spaces and . _ -
export function cleanFontName(name: string): string {
  return name
    .replace(/[^\p{L}\p{N} ._-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
}

// What was stored may be from another build or cut short, so every part that
// does not read as a setting falls back to its default.
export function parseAppearance(stored: string | null): Appearance {
  let value: unknown;
  try {
    value = JSON.parse(stored ?? "null");
  } catch {
    return DEFAULT;
  }
  if (typeof value !== "object" || value === null) return DEFAULT;
  const { font, size } = value as Record<string, unknown>;
  return {
    font: (typeof font === "string" && cleanFontName(font)) || DEFAULT.font,
    size: Number.isFinite(size) ? clampSize(size as number) : DEFAULT.size,
  };
}

// One step larger or smaller, or with no step back to the default size.
export function resized<T extends Appearance>(appearance: T, step: number): T {
  return { ...appearance, size: step === 0 ? DEFAULT.size : clampSize(appearance.size + step) };
}

// A named font falls back to the monospace stack where it is not installed.
export function fontFamily(font: string): string {
  return TOKEN[font] ?? `"${cleanFontName(font)}", var(--font-mono)`;
}

export function applyAppearance(
  appearance: Appearance,
  root: HTMLElement = document.documentElement,
): void {
  root.style.setProperty("--editor-font", fontFamily(appearance.font));
  root.style.setProperty("--editor-size", `${appearance.size}px`);
}

function clampSize(size: number): number {
  return Math.min(Math.max(Math.round(size), SIZES.min), SIZES.max);
}
