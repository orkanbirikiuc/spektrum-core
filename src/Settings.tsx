import { useEffect, useRef, useState } from "react";
import { type Appearance, cleanFontName, DEFAULT, FONTS, resized, SIZES } from "./appearance";
import { chordFrom, showChord } from "./chord";
import type { Summon } from "./core";
import { type SyncApi, SyncSettings } from "./SyncSettings";
import { useDismiss } from "./useDismiss";

const MAC = navigator.userAgent.includes("Mac");
const FONT_NAMES: Record<string, string> = { mono: "Mono", sans: "Sans", serif: "Serif" };

const SECTIONS = { general: "General", sync: "Sync" } as const;
export type Section = keyof typeof SECTIONS;

type Props = {
  read: () => Promise<Summon>;
  change: (chord: string) => Promise<Summon>;
  appearance: Appearance;
  onAppearance: (next: Appearance) => void;
  sync: SyncApi;
  // The section to open with.
  section?: Section;
  onClose: () => void;
};

// The settings there are, in sections: the chord that shows and hides the
// window and how the text looks, and the library's sync. A change takes
// effect as it is made.
export function Settings({
  read,
  change,
  appearance,
  onAppearance,
  sync,
  section: first = "general",
  onClose,
}: Props) {
  const [section, setSection] = useState<Section>(first);
  const [summon, setSummon] = useState<Summon>();
  const [recording, setRecording] = useState(false);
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
        if (event.key === "Escape") onClose();
        else if (inField) return;
        else if (plain && event.key === "Enter" && section === "general") setRecording(true);
      } else if (plain && event.key === "Escape") {
        setRecording(false);
      } else {
        const chord = chordFrom(event);
        if (chord) {
          setRecording(false);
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
  }, [recording, change, onClose, section]);

  const taken = summon && !summon.registered && !problem;
  const named = (FONTS as readonly string[]).includes(appearance.font) ? "" : appearance.font;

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
                setRecording(false);
                setSection(each);
              }}
            >
              {SECTIONS[each]}
            </button>
          ))}
        </nav>
        <div className="settings-pane">
          <h2 className="settings-heading">{SECTIONS[section]}</h2>
          {section === "sync" ? <SyncSettings sync={sync} /> : general()}
        </div>
      </div>
    </div>
  );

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
            onClick={() => setRecording(!recording)}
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
                aria-pressed={appearance.font === font}
                onClick={() => onAppearance({ ...appearance, font })}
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
              onAppearance({
                ...appearance,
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
            disabled={appearance.size <= SIZES.min}
            onClick={() => onAppearance(resized(appearance, -1))}
          >
            −
          </button>
          <output className="settings-value">{appearance.size}</output>
          <button
            type="button"
            tabIndex={-1}
            className="text-button step"
            aria-label="Larger text"
            disabled={appearance.size >= SIZES.max}
            onClick={() => onAppearance(resized(appearance, 1))}
          >
            +
          </button>
        </div>
      </>
    );
  }
}
