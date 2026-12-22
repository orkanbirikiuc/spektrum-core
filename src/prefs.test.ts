import { expect, test } from "vitest";
import { DEFAULT_PREFS, parsePrefs } from "./prefs";

test("what was stored comes back, and what an older build stored gets the defaults", () => {
  const prefs = {
    font: "serif",
    size: 16,
    tabs: "lines",
    tabLimit: 4,
    keys: { library: "Mod+L" },
    tasks: { panel: "side", view: "v1" },
  };
  expect(parsePrefs(JSON.stringify(prefs))).toEqual(prefs);
  expect(parsePrefs('{"font":"serif","size":16}')).toEqual({
    ...DEFAULT_PREFS,
    font: "serif",
    size: 16,
  });
});

test("a part that does not read falls back by itself", () => {
  expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
  expect(parsePrefs("{cut")).toEqual(DEFAULT_PREFS);
  expect(
    parsePrefs('{"tabs":"grid","tabLimit":99,"keys":{"gone":"Mod+L","keep":3},"tasks":7}'),
  ).toEqual({ ...DEFAULT_PREFS, tabLimit: 12 });
});
