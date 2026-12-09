import { expect, test } from "vitest";
import { COLORS, keyNames, nextColor } from "./kept";

test("the colours go round, through none", () => {
  const seen: (string | null)[] = [];
  let color: string | null = null;
  do {
    color = nextColor(color);
    seen.push(color);
  } while (color !== null);

  expect(seen).toEqual([...COLORS, null]);
  expect(nextColor("a colour from a newer build")).toBe(COLORS[0]);
});

test("the keys read as each system writes them", () => {
  expect(keyNames(true)).toMatchObject({ copy: "⌘↵", open: "⌥↵", keep: "⌘S" });
  expect(keyNames(false)).toMatchObject({ copy: "Ctrl+Enter", open: "Alt+Enter", keep: "Ctrl+S" });
});
