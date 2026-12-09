// Shows the interface in a browser with a stand-in for the core, so it can be
// looked at, and photographed by scripts/preview, without the app. The dev
// server serves it at /preview.html. It is never part of a build.
//
//   ?scheme=dark        light or dark, whatever the system says
//   ?tabs=12            how many open tabs
//   ?title=A long line  the first line of the first tab
//   ?show=find          find, switcher or settings, opened once the page is up
//   ?q=deploy           typed into the find field or the switcher
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";

const params = new URLSearchParams(location.search);
const scheme = params.get("scheme");
if (scheme) document.documentElement.style.colorScheme = scheme;

const TEXTS = [
  "# Deploy checklist\n\nYou are working in the `spektrum-core` repository.\n\n1. Run `scripts/verify` and read what it prints.\n2. Deploy to staging, then check the logs.\n3. Report **only** what you saw.\n\n> Never deploy on a Friday.\n\nSee [the runbook](https://example.com/runbook) for the rest.",
  "Review the pull request and list what could break.",
  "## Notes from the call\n\nİstanbul office moves in March.",
  "Translate the release notes into Turkish.",
];
const title = params.get("title");
if (title) TEXTS[0] = `${title}\n\n${TEXTS[0]}`;
const buffers = Array.from({ length: Number(params.get("tabs") ?? 3) }, (_, position) => ({
  id: `b${position}`,
  content: TEXTS[position % TEXTS.length] ?? "",
  position,
  view: null,
}));
const HOUR = 3_600_000;
const closed = [
  { id: "c0", head: "Prompt for the migration", excerpt: null, closed_at: Date.now() - 2 * HOUR },
  { id: "c1", head: "# Old deploy notes", excerpt: null, closed_at: Date.now() - 50 * HOUR },
];
let settings: string | null = params.get("settings");

mockWindows("main");
mockIPC(
  (command, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    switch (command) {
      case "open_session":
        return { buffers, active: "b0", settings };
      case "closed_buffers": {
        const query = String(args.query ?? "").toLowerCase();
        return closed
          .filter((buffer) => buffer.head.toLowerCase().includes(query))
          .map((buffer) => ({ ...buffer, excerpt: query ? buffer.head : null }));
      }
      case "summon_shortcut":
        return { chord: "Alt+Shift+Space", registered: true };
      case "set_summon_shortcut":
        return { chord: args.chord, registered: true };
      case "save_settings":
        settings = String(args.settings);
        return null;
      case "create_buffer":
        return { id: `n${Date.now()}`, content: "", position: buffers.length, view: null };
      default:
        return null;
    }
  },
  { shouldMockEvents: true },
);

const mod = /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
const press = (key: string, code: string) =>
  document
    .querySelector(".cm-content")
    ?.dispatchEvent(
      new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...mod }),
    );
const type = (selector: string, text: string) => {
  const field = document.querySelector<HTMLInputElement>(selector);
  if (!field) return;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true }));
};

await import("./main");
setTimeout(() => {
  const query = params.get("q") ?? "";
  switch (params.get("show")) {
    case "find":
      press("f", "KeyF");
      type(".find input[name=search]", query);
      break;
    case "switcher":
      press("p", "KeyP");
      setTimeout(() => type(".switcher-query", query), 100);
      break;
    case "settings":
      press(",", "Comma");
      break;
  }
}, 300);
