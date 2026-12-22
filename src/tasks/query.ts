// The one small language of the tasks. The same words add a task, edit it,
// narrow a list and make a view:
//
//   #work     a tag, for the kind of work
//   @claude   whose it is to do, and @me for the owner
//   !today    the day it is meant for: today, tomorrow, mon to sun, or 2026-12-30
//   -#work    in a view or a filter only: not that
//
// Every other word is the title, or in a filter is looked for in the title and
// the note. No DOM here, and nothing of the store's.
import type { Task } from "../core";
import { fold } from "../tabSearch";

export type Terms = {
  words: string[];
  tags: string[];
  // Null is the owner, undefined says nothing about it.
  who?: string | null;
  day?: string;
  not: { tags: string[]; who: (string | null)[]; day: boolean };
};

const TAG = /^#(\p{L}[\p{L}\p{N}_/-]*)$/u;
const WHO = /^@(\p{L}[\p{L}\p{N}_-]*)$/u;
const DAY = /^!([a-z]+|\d{4}-\d{2}-\d{2})$/i;
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

// A day as it is stored, by the clock on the wall.
export function dayOf(date: Date): string {
  const two = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

// Noon, so that no change of the clocks moves it to another day.
const dateOf = (day: string) => new Date(`${day}T12:00:00`);

export function addDays(day: string, days: number): string {
  const date = dateOf(day);
  date.setDate(date.getDate() + days);
  return dayOf(date);
}

function readDay(word: string, today: string): string | undefined {
  const name = word.toLowerCase();
  if (name === "today") return today;
  if (name === "tomorrow") return addDays(today, 1);
  const weekday = name.length >= 3 ? WEEKDAYS.indexOf(name.slice(0, 3)) : -1;
  if (weekday !== -1 && /^(sun|mon|tues?|wednes|thurs?|fri|satur|wed|thu|sat)(day)?$/.test(name)) {
    // The next one, so a Monday named on a Monday is a week away.
    const ahead = (weekday - dateOf(today).getDay() + 7) % 7 || 7;
    return addDays(today, ahead);
  }
  if (!/^\d/.test(name)) return undefined;
  const date = dateOf(name);
  return !Number.isNaN(date.getTime()) && dayOf(date) === name ? name : undefined;
}

export function parse(text: string, today: string): Terms {
  const terms: Terms = { words: [], tags: [], not: { tags: [], who: [], day: false } };
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const not = word.startsWith("-");
    const sign = not ? word.slice(1) : word;
    const tag = TAG.exec(sign)?.[1]?.toLowerCase();
    const name = WHO.exec(sign)?.[1]?.toLowerCase();
    const who = name === "me" ? null : name;
    const day = DAY.exec(sign)?.[1];
    const on = day && readDay(day, today);
    if (tag) {
      const tags = not ? terms.not.tags : terms.tags;
      if (!tags.includes(tag)) tags.push(tag);
    } else if (who !== undefined) {
      if (not) terms.not.who.push(who);
      else terms.who = who;
    } else if (on) {
      if (not) terms.not.day = true;
      else terms.day = on;
    } else {
      terms.words.push(word);
    }
  }
  return terms;
}

// A task as the language writes it, for editing it in one line.
export function write(task: Pick<Task, "title" | "tags" | "who" | "day">, today: string): string {
  const day = task.day === today ? "today" : task.day;
  return [
    task.title,
    ...task.tags.map((tag) => `#${tag}`),
    ...(task.who ? [`@${task.who}`] : []),
    ...(day ? [`!${day}`] : []),
  ].join(" ");
}

// Whether a task is in what the terms ask for. A day asks for everything
// meant for it or for a day before it, so what was not done stays in sight.
export function matches(task: Task, terms: Terms): boolean {
  const { not } = terms;
  const tags = task.tags.map((tag) => tag.toLowerCase());
  const who = task.who?.toLowerCase() ?? null;
  if (!terms.tags.every((tag) => tags.includes(tag))) return false;
  if (not.tags.some((tag) => tags.includes(tag))) return false;
  if (terms.who !== undefined && terms.who !== who) return false;
  if (not.who.includes(who)) return false;
  if (terms.day && !(task.day && task.day <= terms.day)) return false;
  if (not.day && task.day) return false;
  if (terms.words.length === 0) return true;
  const text = fold(`${task.title}\n${task.note}`);
  return terms.words.every((word) => text.includes(fold(word)));
}

// How a day reads in a row: "Today", "Tomorrow", "Fri" within the week, "30 Dec".
export function showDay(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  if (day === addDays(today, -1)) return "Yesterday";
  const date = dateOf(day);
  if (Number.isNaN(date.getTime())) return day;
  if (day > today && day < addDays(today, 7)) {
    return date.toLocaleDateString("en-GB", { weekday: "short" });
  }
  const year = day.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year });
}
