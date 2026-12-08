import { expect, test } from "vitest";
import { ago, excerptFrom, fold, matchTab, titleFrom } from "./tabSearch";

const tab = (title: string, text: string) => ({ id: "t", title, lines: () => text.split("\n") });

test("folding ignores case and the dot on a Turkish i", () => {
  expect(fold("Deploy")).toBe("deploy");
  expect(fold("İstanbul")).toBe("istanbul");
  expect(fold("ISPARTA")).toBe(fold("ısparta"));
});

test("the title is the first line with text, without heading marks", () => {
  expect(titleFrom(["", "  ", "## Plan for today", "more"])).toBe("Plan for today");
  expect(titleFrom(["#hashtag stays"])).toBe("#hashtag stays");
  expect(titleFrom(["", ""])).toBe("");
  expect(titleFrom([...Array(100).fill(""), "too far down"])).toBe("");
});

test("an empty query lists every tab, with no excerpt", () => {
  expect(matchTab(tab("Notes", "Notes\nbody"), "  ")).toEqual({ id: "t", title: "Notes" });
});

test("a match in the title needs no excerpt", () => {
  expect(matchTab(tab("Release Notes", "Release Notes\nbody"), "notes")).toEqual({
    id: "t",
    title: "Release Notes",
  });
});

test("a match in the text brings its line along", () => {
  expect(matchTab(tab("Notes", "Notes\n\n  Deploy to STAGING on Friday \nend"), "staging")).toEqual(
    { id: "t", title: "Notes", excerpt: "Deploy to STAGING on Friday" },
  );
});

test("a tab without the query is left out", () => {
  expect(matchTab(tab("Notes", "Notes\nbody"), "missing")).toBeUndefined();
});

test("a long line is cut around the match", () => {
  const line = `${"a".repeat(300)}needle${"b".repeat(300)}`;
  const cut = excerptFrom([line], "needle");

  expect(cut).toContain("needle");
  expect(cut?.startsWith("…") && cut.endsWith("…")).toBe(true);
  expect(cut).toHaveLength(162);
});

test("time since closing reads in the largest unit that fits", () => {
  const minute = 60_000;
  const day = 24 * 60 * minute;
  const cases: [number, string][] = [
    [20_000, "now"],
    [5 * minute, "5 min"],
    [3 * 60 * minute, "3 h"],
    [2 * day, "2 d"],
    [21 * day, "3 wk"],
    [90 * day, "3 mo"],
    [800 * day, "2 yr"],
  ];
  for (const [elapsed, text] of cases) expect(ago(0, elapsed)).toBe(text);
});
