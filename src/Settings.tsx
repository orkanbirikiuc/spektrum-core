import { useEffect, useRef, useState } from "react";
import { AgentSettings } from "./AgentSettings";
import { cleanFontName, DEFAULT, FONTS, resized, SIZES } from "./appearance";
import { chordFrom, showChord } from "./chord";
import type { Summon } from "./core";
import {
  type Bindings,
  COMMAND_NAMES,
  COMMANDS,
  type Command,
  chordsOf,
  commandFor,
  MAC,
  refusal,
  showKeys,
} from "./keys";
import { type Prefs, TAB_LAYOUTS, TAB_LIMITS, type TabLayout } from "./prefs";
import { type SyncApi, SyncSettings } from "./SyncSettings";
import { useDismiss } from "./useDismiss";

const FONT_NAMES: Record<string, string> = { mono: "Mono", sans: "Sans", serif: "Serif" };

const LAYOUT_NAMES: Record<TabLayout, string> = {
  recent: "Recent",
  lines: "Lines",
  scroll: "One line",
};

const LAYOUT_NOTES: Record<TabLayout, string> = {
  recent: "The tabs you used last, as many as fit up to this number. A count opens the others.",
  lines: "Every tab, on as many lines as they need.",
  scroll: "Every tab on one line that scrolls.",
};

const SECTIONS = { general: "General", keys: "Shortcuts", sync: "Sync", agents: "Agents" } as const;
export type Section = keyof typeof SECTIONS;

type Props = {
  read: () => Promise<Summon>;
  change: (chord: string) => Promise<Summon>;
  prefs: Prefs;
  onPrefs: (next: Prefs) => void;
  bindings: Bindings;
  sync: SyncApi;
  // Where this copy of the app is, which is what an agent starts.
  program: () => Promise<string>;
  onCopy: (text: string) => Promise<void>;
  // The section to open with.
  section?: Section;
  onClose: () => void;
};

// The settings there are, in sections: the chord that shows and hides the
// window, how the text looks and how the tabs are laid out, the shortcuts
// inside the window, and sync. A change takes effect as it is made.
export function Settings({
  read,
  change,
  prefs,
  onPrefs,
  bindings,
  sync,
  program,
  onCopy,
  section: first = "general",
  onClose,
}: Props) {
  const [section, setSection] = useState<Section>(first);
  const [summon, setSummon] = useState<Summon>();
  const [recording, setRecording] = useState<"summon" | Command>();
  const [problem, setProblem] = useState<string>();
  const panel = useRef<HTMLDivElement>(null);
  useDismiss(panel, onClose);

  useEffect(() => {
    panel.current?.focus();
    read().then(setSummon, (error: unknown) => setProblem(String(error)));
  }, [read]);

  // While a chord is awaited every key press is that chord. Otherwise keys go
  // to the panel's own fields and nowhere else, so nothing is typed into the
  // text behind it.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const plain = !(event.ctrlKey || event.altKey || event.metaKey || event.shiftKey);
      const inField = event.target instanceof HTMLInputElement;
      if (!recording) {
        if (event.key === "Escape" || commandFor(event, bindings) === "settings") onClose();
        else if (inField) return;
        else if (plain && event.key === "Enter" && section === "general") setRecording("summon");
      } else if (plain && event.key === "Escape") {
        setRecording(undefined);
      } else if (recording !== "summon") {
        const chord = chordsOf(event)[0];
        if (chord) {
          const refused = refusal(chord, recording, bindings);
          setProblem(refused);
          setRecording(undefined);
          if (!refused) onPrefs({ ...prefs, keys: { ...prefs.keys, [recording]: chord } });
        }
      } else {
        const chord = chordFrom(event);
        if (chord) {
          setRecording(undefined);
          change(chord).then(
            (now) => {
              setSummon(now);
              setProblem(undefined);
            },
            (error: unknown) => setProblem(String(error)),
          );
        }
      }
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording, change, onClose, section, bindings, prefs, onPrefs]);

  const taken = summon && !summon.registered && !problem;
  const named = (FONTS as readonly string[]).includes(prefs.font) ? "" : prefs.font;

  return (
    <div className="overlay-layer">
      <div
        ref={panel}
        className="overlay settings"
        role="dialog"
        aria-label="Settings"
        tabIndex={-1}
      >
        <nav className="settings-nav" aria-label="Sections">
          {(Object.keys(SECTIONS) as Section[]).map((each) => (
            <button
              key={each}
              type="button"
              tabIndex={-1}
              className="settings-tab"
              aria-pressed={section === each}
              onClick={() => {
                setRecording(undefined);
                setProblem(undefined);
                setSection(each);
              }}
            >
              {SECTIONS[each]}
            </button>
          ))}
        </nav>
        <div className="settings-pane">
          <h2 className="settings-heading">{SECTIONS[section]}</h2>
          {section === "sync" && <SyncSettings sync={sync} />}
          {section === "agents" && <AgentSettings program={program} onCopy={onCopy} />}
          {section === "keys" && shortcuts()}
          {section === "general" && general()}
        </div>
      </div>
    </div>
  );

  // Back to what the command had, unless another has taken it meanwhile.
  function restore(command: Command) {
    const { [command]: _, ...keys } = prefs.keys;
    const refused = COMMANDS[command].keys
      .map((chord) => refusal(MAC ? chord : chord.replace(/^Ctrl\+/, "Mod+"), command, bindings))
      .find(Boolean);
    setProblem(refused);
    if (!refused) onPrefs({ ...prefs, keys });
  }

  function shortcuts() {
    return (
      <>
        <p className="settings-note">
          The one that shows and hides spektrum is under General. A tab by its place is{" "}
          {showKeys("Mod+1")} to {showKeys("Mod+9").slice(-1)}.
        </p>
        {problem && <p className="settings-problem">{problem}</p>}
        {COMMAND_NAMES.map((command) => (
          <div key={command} className="settings-row" data-command={command}>
            <span className="settings-label">{COMMANDS[command].label}</span>
            {prefs.keys[command] && recording !== command && (
              <button
                type="button"
                tabIndex={-1}
                className="foot-action"
                onClick={() => restore(command)}
              >
                Default
              </button>
            )}
            <button
              type="button"
              tabIndex={-1}
              className="chord"
              title="Change the shortcut"
              data-recording={recording === command || undefined}
              onClick={() => {
                setProblem(undefined);
                setRecording(recording === command ? undefined : command);
              }}
            >
              {recording === command
                ? "Press the new shortcut"
                : bindings[command].map((chord) => showKeys(chord)).join("  or  ")}
            </button>
          </div>
        ))}
      </>
    );
  }

  function general() {
    return (
      <>
        <div className="settings-row">
          <span className="settings-label">Show and hide spektrum</span>
          <kbd className="chord" data-recording={recording || undefined}>
            {recording ? "Press the new shortcut" : summon ? showChord(summon.chord, MAC) : "…"}
          </kbd>
          <button
            type="button"
            tabIndex={-1}
            className="text-button"
            onClick={() => setRecording(recording ? undefined : "summon")}
          >
            {recording ? "Cancel" : "Change"}
          </button>
        </div>
        {taken && (
          <p className="settings-problem">
            {showChord(summon.chord, MAC)} is taken by another app. Choose another.
          </p>
        )}
        {problem && <p className="settings-problem">{problem}</p>}

        <div className="settings-row">
          <span className="settings-label">Font</span>
          <div className="segments">
            {FONTS.map((font) => (
              <button
                key={font}
                type="button"
                tabIndex={-1}
                className="segment"
                aria-pressed={prefs.font === font}
                onClick={() => onPrefs({ ...prefs, font })}
              >
                {FONT_NAMES[font]}
              </button>
            ))}
          </div>
          <input
            className="settings-field"
            aria-label="A font by name"
            placeholder="or a font by name"
            spellCheck={false}
            value={named}
            onChange={(event) =>
              onPrefs({
                ...prefs,
                font: cleanFontName(event.target.value) || DEFAULT.font,
              })
            }
          />
        </div>

        <div className="settings-row">
          <span className="settings-label">Text size</span>
          <button
            type="button"
            tabIndex={-1}
            className="text-button step"
            aria-label="Smaller text"
            disabled={prefs.size <= SIZES.min}
            onClick={() => onPrefs(resized(prefs, -1))}
          >
            −
          </button>
          <output className="settings-value">{prefs.size}</output>
          <button
            type="button"
            tabIndex={-1}
            className="text-button step"
            aria-label="Larger text"
            disabled={prefs.size >= SIZES.max}
            onClick={() => onPrefs(resized(prefs, 1))}
          >
            +
          </button>
        </div>

        <div className="settings-row">
          <span className="settings-label">Tabs</span>
          {prefs.tabs === "recent" && (
            <>
              <button
                type="button"
                tabIndex={-1}
                className="text-button step"
                aria-label="Fewer tabs"
                disabled={prefs.tabLimit <= TAB_LIMITS.min}
                onClick={() => onPrefs({ ...prefs, tabLimit: prefs.tabLimit - 1 })}
              >
                −
              </button>
              <output className="settings-value">{prefs.tabLimit}</output>
              <button
                type="button"
                tabIndex={-1}
                className="text-button step"
                aria-label="More tabs"
                disabled={prefs.tabLimit >= TAB_LIMITS.max}
                onClick={() => onPrefs({ ...prefs, tabLimit: prefs.tabLimit + 1 })}
              >
                +
              </button>
            </>
          )}
          <div className="segments">
            {TAB_LAYOUTS.map((layout) => (
              <button
                key={layout}
                type="button"
                tabIndex={-1}
                className="segment"
                aria-pressed={prefs.tabs === layout}
                onClick={() => onPrefs({ ...prefs, tabs: layout })}
              >
                {LAYOUT_NAMES[layout]}
              </button>
            ))}
          </div>
        </div>
        <p className="settings-note">{LAYOUT_NOTES[prefs.tabs]}</p>
      </>
    );
  }
}
