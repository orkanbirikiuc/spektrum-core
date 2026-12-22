// Shows the interface in a browser with a stand-in for the core, so it can be
// looked at, and photographed by scripts/preview, without the app. The dev
// server serves it at /preview.html. It is never part of a build.
//
//   ?scheme=dark        light or dark, whatever the system says
//   ?tabs=12            how many open tabs
//   ?title=A long line  the first line of the first tab
//   ?show=find          find, switcher, settings, library or keep, opened once the page is up
//   ?q=deploy           typed into the find field, the switcher or the library
//   ?copy=edited        the first tab is a working copy of a kept text: kept, edited or behind
//   ?show=sync          the settings at their sync section
//   ?show=keys          the settings at the shortcuts
//   ?show=edit          the tasks with the first one being edited, as with ?panel
//   ?panel=side         the tasks beside the text, or page for the whole window
//   ?view=work          the view of the tasks in front
//   ?layout=lines       how the tabs are laid out: recent, lines or scroll
//   ?sync=tied          how sync stands there: apart, tied, failing or restored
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
const REVIEW =
  "Review {{target}} for correctness. Report only what you verified,\nwith the file and line for each finding.\n\n## Context\n\n{{context}}\n\n## Out of scope\n\nStyle, naming, and anything the linter already reports.";
const ITEMS = [
  [
    "Environment: this Mac",
    "Blocks",
    "blue",
    "You are working on macOS 27, Apple silicon. The shell is zsh.",
  ],
  [
    "Conventions: commits and comments",
    "Blocks",
    "blue",
    "Small commits straight to main. No comments unless needed.",
  ],
  ["Review request", "Templates", "amber", REVIEW],
  [
    "Handoff note",
    "Templates",
    "green",
    "State of the work as of {{date}}: what is built, what is open.",
  ],
  [
    "Environment: Windows PC",
    "Blocks",
    "blue",
    "You are working on Windows 11 with WSL2 (Ubuntu).",
  ],
  ["Reading list", null, null, "Papers and posts to get through this month."],
].map(([name, group, color, content], index) => ({
  id: `i${index}`,
  name: name ?? "",
  group: group ?? null,
  color: color ?? null,
  content: content ?? "",
  revision: 2,
}));
const firstLine = (text: string) => text.split("\n")[0] ?? "";

const buffers = Array.from({ length: Number(params.get("tabs") ?? 3) }, (_, position) => ({
  id: `b${position}`,
  content: TEXTS[position % TEXTS.length] ?? "",
  position,
  view: null,
  link: null as { item: (typeof ITEMS)[number]; revision: number } | null,
}));
const copy = params.get("copy");
const review = ITEMS[2];
if (copy && buffers[0] && review) {
  buffers[0].content = copy === "kept" ? review.content : `${review.content}\n\nKeep it short.`;
  buffers[0].link = { item: review, revision: copy === "behind" ? 1 : 2 };
}
const HOUR = 3_600_000;
const closed = [
  { id: "c0", head: "Prompt for the migration", excerpt: null, closed_at: Date.now() - 2 * HOUR },
  { id: "c1", head: "# Old deploy notes", excerpt: null, closed_at: Date.now() - 50 * HOUR },
];
let settings: string | null = params.get("settings");
const panel = params.get("panel");
const layout = params.get("layout");
if (panel || layout) {
  settings = JSON.stringify({
    tabs: layout ?? "recent",
    tasks: { panel: panel ?? "closed", view: params.get("view") ?? "all" },
  });
}
const day = (days: number) => {
  const date = new Date(Date.now() + days * 24 * HOUR);
  const two = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
};
const TASKS = (
  [
    ["Answer the review on the billing change", ["work"], null, day(-1), "open", ""],
    [
      "Write the migration plan",
      ["work"],
      null,
      day(0),
      "doing",
      "Start from the notes of Monday.\nKeep the old table until both machines are updated.",
    ],
    [
      "Find why the nightly build is slow, and say what it would take to halve it",
      ["work", "ci"],
      "claude",
      day(0),
      "open",
      "Look at the cache first.",
    ],
    ["Book the train", ["home"], null, day(3), "open", ""],
    ["Read about local-first sync", [], null, null, "open", ""],
    ["Renew the domain", ["home"], null, day(0), "done", ""],
    ["Send the invoice", ["work"], null, null, "done", ""],
  ] as const
).map(([title, tags, who, on, state, note], index) => ({
  id: `t${index}`,
  title,
  note,
  tags: [...tags],
  who,
  by: null,
  state,
  day: on,
  rank: `a${index}`,
  created_at: index,
  done_at: state === "done" ? Date.now() - index : null,
  comments:
    index === 0
      ? [
          {
            id: "c1",
            by: "claude",
            text: "The totals differ by the tax. Which one is right?",
            created_at: 1,
          },
          { id: "c2", by: null, text: "The one without it.", created_at: 2 },
        ]
      : [],
}));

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
        return {
          id: `n${Date.now()}`,
          content: "",
          position: buffers.length,
          view: null,
          link: null,
        };
      case "find_items": {
        const words = String(args.query ?? "")
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean);
        return ITEMS.filter((item) =>
          words.every((word) =>
            `${item.name} ${item.group} ${item.content}`.toLowerCase().includes(word),
          ),
        ).map(({ content, ...item }) => ({ ...item, excerpt: firstLine(content) }));
      }
      case "item":
        return ITEMS.find((item) => item.id === args.id) ?? null;
      case "agent_command":
        return "/Applications/spektrum.app/Contents/MacOS/spektrum";
      case "tasks":
        return TASKS;
      case "task_views":
        return [
          { id: "work", name: "Day job", query: "#work", rank: "a" },
          { id: "home", name: "Home", query: "-#work", rank: "b" },
        ];
      case "add_task":
        return { ...TASKS[0], ...(args.task as object), id: `n${Date.now()}`, rank: "z", note: "" };
      case "change_task":
        return { ...TASKS.find((task) => task.id === args.id), ...(args.change as object) };
      case "sync_status": {
        const sync = params.get("sync") ?? "apart";
        const tied = sync !== "apart";
        return {
          url: tied ? "https://sync.example.net/" : null,
          device: tied ? "Mac" : null,
          last: tied ? Date.now() - 2 * 60_000 : null,
          error: sync === "failing" ? "the server could not be reached" : null,
          stopped: sync === "restored" ? { why: "restored", epoch: 2 } : null,
          held: sync === "failing" ? 1 : 0,
          refused: 0,
        };
      }
      case "item_groups":
        return ["Blocks", "Templates"];
      case "describe_item": {
        const item = ITEMS.find((each) => each.id === args.id);
        return Object.assign(item ?? {}, { name: args.name, group: args.group, color: args.color });
      }
      case "keep":
        return {
          outcome: "done",
          item: {
            ...ITEMS.find((each) => each.id === args.id),
            content: args.content,
            revision: 3,
          },
        };
      case "keep_new":
        return {
          id: `k${Date.now()}`,
          name: args.name,
          content: args.content,
          group: args.group,
          color: null,
          revision: 1,
        };
      case "open_item": {
        const item = ITEMS.find((each) => each.id === args.id);
        return {
          id: `n${Date.now()}`,
          content: item?.content ?? "",
          position: buffers.length,
          view: null,
          link: item ? { item, revision: item.revision } : null,
        };
      }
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
    case "sync":
    case "keys":
    case "agents":
      press(",", "Comma");
      setTimeout(() => {
        const tabs = [...document.querySelectorAll<HTMLButtonElement>(".settings-tab")];
        const wanted = { keys: "Shortcuts", agents: "Agents" }[params.get("show") ?? ""] ?? "Sync";
        tabs.find((tab) => tab.textContent === wanted)?.click();
      }, 100);
      break;
    case "edit":
      document.querySelector<HTMLElement>(".tasks")?.focus();
      document
        .querySelector(".task")
        ?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
      break;
    case "library":
      press("k", "KeyK");
      setTimeout(() => type(".switcher-query", query), 100);
      break;
    case "keep":
      press("s", "KeyS");
      break;
  }
}, 300);
