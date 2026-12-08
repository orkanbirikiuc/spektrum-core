import { expect, test } from "vitest";
import {
  applyAppearance,
  cleanFontName,
  DEFAULT,
  fontFamily,
  parseAppearance,
  resized,
  SIZES,
} from "./appearance";

test("nothing stored, or nothing readable, gives the defaults", () => {
  expect(parseAppearance(null)).toEqual(DEFAULT);
  expect(parseAppearance("{not json")).toEqual(DEFAULT);
  expect(parseAppearance("[1]")).toEqual({ font: "mono", size: 13 });
  expect(parseAppearance('"text"')).toEqual(DEFAULT);
});

test("each part is read on its own and kept within bounds", () => {
  expect(parseAppearance('{"font":"serif","size":16}')).toEqual({ font: "serif", size: 16 });
  expect(parseAppearance('{"font":7,"size":"big"}')).toEqual(DEFAULT);
  expect(parseAppearance('{"size":400}')).toEqual({ font: "mono", size: SIZES.max });
  expect(parseAppearance('{"size":15.6,"later":"ignored"}')).toEqual({ font: "mono", size: 16 });
});

test("a font's name cannot carry anything but a name into a style", () => {
  expect(cleanFontName('  JetBrains   Mono"; color: red  ')).toBe("JetBrains Mono color red");
  expect(cleanFontName("Iosevka-Term_SS08 v2.0")).toBe("Iosevka-Term_SS08 v2.0");
  expect(parseAppearance('{"font":"\\";}"}').font).toBe("mono");
});

test("size steps stop at the bounds, and no step means the default", () => {
  expect(resized({ font: "sans", size: 13 }, 1)).toEqual({ font: "sans", size: 14 });
  expect(resized({ font: "sans", size: SIZES.min }, -1).size).toBe(SIZES.min);
  expect(resized({ font: "sans", size: SIZES.max }, 1).size).toBe(SIZES.max);
  expect(resized({ font: "sans", size: 20 }, 0)).toEqual({ font: "sans", size: 13 });
});

test("the three families are tokens, and a named font falls back to monospace", () => {
  expect(fontFamily("mono")).toBe("var(--font-mono)");
  expect(fontFamily("sans")).toBe("var(--font-ui)");
  expect(fontFamily("serif")).toBe("var(--font-serif)");
  expect(fontFamily("JetBrains Mono")).toBe('"JetBrains Mono", var(--font-mono)');
});

test("applying sets the two tokens the editor reads", () => {
  const root = document.createElement("div");

  applyAppearance({ font: "Menlo", size: 15 }, root);

  expect(root.style.getPropertyValue("--editor-font")).toBe('"Menlo", var(--font-mono)');
  expect(root.style.getPropertyValue("--editor-size")).toBe("15px");
});
