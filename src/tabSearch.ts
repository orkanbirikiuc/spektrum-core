// What the tab switcher lists and how it matches. No DOM here.

// One row: a tab that is open, or with `closedAt` one that was closed then.
export type Entry = { id: string; title: string; excerpt?: string; closedAt?: number };

const EXCERPT_CHARS = 160;

// Text as search compares it: without case, and with the dotted and dotless i
// of Turkish taken as one letter. The store folds the same way.
export function fold(text: string): string {
  return text.toLowerCase().replaceAll("̇", "").replaceAll("ı", "i");
}

// The first line with text among the first hundred, without Markdown heading marks.
export function titleFrom(lines: Iterable<string>): string {
  let seen = 0;
  for (const line of lines) {
    const text = line.trim();
    if (text) return text.replace(/^#{1,6}\s+/, "").slice(0, 80);
    if (++seen === 100) break;
  }
  return "";
}

// The first line that holds `needle`, cut to fit a row with the match in it.
export function excerptFrom(lines: Iterable<string>, needle: string): string | undefined {
  for (const raw of lines) {
    const line = raw.trim();
    const at = fold(line).indexOf(needle);
    if (at === -1) continue;
    if (line.length <= EXCERPT_CHARS) return line;
    const start = Math.max(0, at - EXCERPT_CHARS / 4);
    const end = start + EXCERPT_CHARS;
    return `${start > 0 ? "…" : ""}${line.slice(start, end)}${end < line.length ? "…" : ""}`;
  }
  return undefined;
}

// An open tab as a row, or undefined when the query is in neither its title
// nor its text. A match in the title needs no excerpt.
export function matchTab(
  tab: { id: string; title: string; lines: () => Iterable<string> },
  query: string,
): Entry | undefined {
  const needle = fold(query.trim());
  const entry = { id: tab.id, title: tab.title };
  if (!needle || fold(tab.title).includes(needle)) return entry;
  const excerpt = excerptFrom(tab.lines(), needle);
  return excerpt === undefined ? undefined : { ...entry, excerpt };
}

// How long ago, in the largest unit that fits: "now", "5 min", "3 h", "2 d", "6 wk", "4 mo", "2 yr".
export function ago(then: number, now: number): string {
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 14) return `${days} d`;
  if (days < 60) return `${Math.floor(days / 7)} wk`;
  if (days < 730) return `${Math.floor(days / 30)} mo`;
  return `${Math.floor(days / 365)} yr`;
}
