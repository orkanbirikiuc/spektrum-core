import type { StateEffect } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

// Where the cursor and the scroll are in one tab. `line` is the start of the
// line at the top edge, and `offset` is where that line's top sits relative to
// the edge, in pixels, so the scroll is tied to text and survives rewrapping.
export type ViewState = { anchor: number; head: number; line: number; offset: number };

export function readView(view: EditorView): ViewState {
  const { anchor, head } = view.state.selection.main;
  const { scrollTop } = view.scrollDOM;
  const block = view.lineBlockAtHeight(scrollTop);
  return { anchor, head, line: block.from, offset: block.top - scrollTop };
}

// What was stored may be from another build or cut short, so anything that
// does not read as a view is no view, and positions are kept inside the text.
export function parseView(stored: string | null, length: number): ViewState | undefined {
  if (!stored) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  const { anchor, head, line, offset } = value as Record<string, unknown>;
  if (![anchor, head, line, offset].every(Number.isFinite)) return undefined;
  const within = (position: unknown) =>
    Math.min(Math.max(Math.trunc(position as number), 0), length);
  return {
    anchor: within(anchor),
    head: within(head),
    line: within(line),
    offset: offset as number,
  };
}

// When a tab was last in front, which the UI keeps beside the view. 0 is not known.
export function parseSeen(stored: string | null): number {
  try {
    const { seen } = JSON.parse(stored ?? "{}") as { seen?: unknown };
    return Number.isFinite(seen) ? (seen as number) : 0;
  } catch {
    return 0;
  }
}

// Scrolls a view back to where `readView` found it.
export function scrollTo({ line, offset }: ViewState): StateEffect<unknown> {
  const effect = EditorView.scrollIntoView(line, {
    y: "start",
    x: "start",
    yMargin: offset,
    xMargin: 0,
  });
  // CodeMirror restores a scroll position exactly only from a snapshot, and
  // makes those only from a live view. This is the same effect, built from
  // stored numbers. viewState.test.ts fails if the two drift apart.
  (effect.value as { isSnapshot: boolean }).isSnapshot = true;
  return effect;
}
