// Everything the interface remembers for this installation: how the text
// looks, how the tabs are laid out, the owner's shortcuts, and where the tasks
// were. The core keeps it as text it does not read (src/appearance.ts).
import { DEFAULT as APPEARANCE, type Appearance, parseAppearance } from "./appearance";
import { COMMAND_NAMES, type OwnKeys } from "./keys";

// "recent" shows the tabs last used and a count of the others, "lines" wraps
// every tab onto more lines, "scroll" keeps every tab on one line.
export const TAB_LAYOUTS = ["recent", "lines", "scroll"] as const;
export type TabLayout = (typeof TAB_LAYOUTS)[number];
export const TAB_LIMITS = { min: 2, max: 12 };

export type TasksPanel = "closed" | "side" | "page";

export type Prefs = Appearance & {
  tabs: TabLayout;
  // How many tabs "recent" shows at most.
  tabLimit: number;
  keys: OwnKeys;
  tasks: { panel: TasksPanel; view: string };
};

export const DEFAULT_PREFS: Prefs = {
  ...APPEARANCE,
  tabs: "recent",
  tabLimit: 6,
  keys: {},
  tasks: { panel: "closed", view: "all" },
};

const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

// As with the appearance, a part that does not read falls back to its default.
export function parsePrefs(stored: string | null): Prefs {
  let value: Record<string, unknown> = {};
  try {
    value = object(JSON.parse(stored ?? "null"));
  } catch {}
  const { tabs, tabLimit } = value;
  const keys = object(value.keys);
  const tasks = object(value.tasks);
  return {
    ...parseAppearance(stored),
    tabs: TAB_LAYOUTS.find((layout) => layout === tabs) ?? DEFAULT_PREFS.tabs,
    tabLimit: Number.isInteger(tabLimit)
      ? Math.min(Math.max(tabLimit as number, TAB_LIMITS.min), TAB_LIMITS.max)
      : DEFAULT_PREFS.tabLimit,
    keys: Object.fromEntries(
      COMMAND_NAMES.flatMap((name) => {
        const chord = keys[name];
        return typeof chord === "string" && chord ? [[name, chord]] : [];
      }),
    ),
    tasks: {
      panel: tasks.panel === "side" || tasks.panel === "page" ? tasks.panel : "closed",
      view: typeof tasks.view === "string" ? tasks.view : DEFAULT_PREFS.tasks.view,
    },
  };
}
