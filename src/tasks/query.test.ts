import { expect, test } from "vitest";
import type { Task } from "../core";
import { matches, parse, showDay, write } from "./query";

// A Tuesday.
const TODAY = "2026-12-22";
const task = (change: Partial<Task> = {}): Task => ({
  id: "t",
  title: "Fix the login",
  note: "",
  tags: [],
  who: null,
  by: null,
  state: "open",
  day: null,
  rank: "a",
  created_at: 0,
  done_at: null,
  comments: [],
  ...change,
});
const holds = (query: string, change: Partial<Task>) => matches(task(change), parse(query, TODAY));

test("signs are read wherever they stand, and the rest are words", () => {
  const terms = parse("Fix #Work the login @Claude !tomorrow #iş", TODAY);
  expect(terms).toMatchObject({
    words: ["Fix", "the", "login"],
    tags: ["work", "iş"],
    who: "claude",
    day: "2026-12-23",
  });
});

test("what only looks like a sign stays a word", () => {
  const { words, tags, who, day } = parse("C# #12 @types/node Wow! !soon !2026-02-30 a@b.c", TODAY);
  expect(words).toHaveLength(7);
  expect([tags, who, day]).toEqual([[], undefined, undefined]);
});

test("days are read by name and by date", () => {
  const day = (word: string) => parse(word, TODAY).day;
  expect(day("!today")).toBe(TODAY);
  expect(day("!fri")).toBe("2026-12-25");
  expect(day("!Tuesday")).toBe("2026-12-29");
  expect(day("!2027-01-03")).toBe("2027-01-03");
});

test("a task written as a line reads back the same", () => {
  const line = write(task({ tags: ["work"], who: "claude", day: TODAY }), TODAY);
  expect(line).toBe("Fix the login #work @claude !today");
  expect(parse(line, TODAY)).toMatchObject({ tags: ["work"], who: "claude", day: TODAY });
});

test("a query asks for all it names and for none of what it denies", () => {
  expect(holds("#work", { tags: ["work", "bug"] })).toBe(true);
  expect(holds("#work #home", { tags: ["work"] })).toBe(false);
  expect(holds("-#work", { tags: ["work"] })).toBe(false);
  expect(holds("-#work", { tags: [] })).toBe(true);
  expect(holds("@me", { who: null })).toBe(true);
  expect(holds("@me", { who: "claude" })).toBe(false);
  expect(holds("@claude", { who: "claude" })).toBe(true);
  expect(holds("-@claude", { who: "claude" })).toBe(false);
  expect(holds("LOGIN fix", {})).toBe(true);
  expect(holds("token", { note: "the token expires" })).toBe(true);
});

test("a day asks for what is meant for it and what was left before it", () => {
  expect(holds("!today", { day: TODAY })).toBe(true);
  expect(holds("!today", { day: "2026-12-20" })).toBe(true);
  expect(holds("!today", { day: "2026-12-23" })).toBe(false);
  expect(holds("!today", {})).toBe(false);
});

test("a day reads short", () => {
  const days = [TODAY, "2026-12-23", "2026-12-21", "2026-12-25", "2026-12-30", "2027-01-03"];
  expect(days.map((day) => showDay(day, TODAY))).toEqual([
    "Today",
    "Tomorrow",
    "Yesterday",
    "Fri",
    "30 Dec",
    "3 Jan 2027",
  ]);
});
