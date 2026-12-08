import { useEffect, useRef, useState } from "react";
import { chordFrom, showChord } from "./chord";
import type { Summon } from "./core";
import { useDismiss } from "./useDismiss";

const MAC = navigator.userAgent.includes("Mac");

type Props = {
  read: () => Promise<Summon>;
  change: (chord: string) => Promise<Summon>;
  onClose: () => void;
};

// The settings there are: the chord that shows and hides the window. While it
// is open every key press comes here, so a new chord can be pressed.
export function Settings({ read, change, onClose }: Props) {
  const [summon, setSummon] = useState<Summon>();
  const [recording, setRecording] = useState(false);
  const [problem, setProblem] = useState<string>();
  const panel = useRef<HTMLDivElement>(null);
  useDismiss(panel, onClose);

  useEffect(() => {
    panel.current?.focus();
    read().then(setSummon, (error: unknown) => setProblem(String(error)));
  }, [read]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const plain = !(event.ctrlKey || event.altKey || event.metaKey || event.shiftKey);
      if (!recording) {
        if (event.key === "Escape") onClose();
        else if (plain && (event.key === "Enter" || event.key === " ")) setRecording(true);
        return;
      }
      if (plain && event.key === "Escape") {
        setRecording(false);
        return;
      }
      const chord = chordFrom(event);
      if (!chord) return;
      setRecording(false);
      change(chord).then(
        (now) => {
          setSummon(now);
          setProblem(undefined);
        },
        (error: unknown) => setProblem(String(error)),
      );
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording, change, onClose]);

  const taken = summon && !summon.registered && !problem;

  return (
    <div className="overlay-layer">
      <div
        ref={panel}
        className="overlay settings"
        role="dialog"
        aria-label="Settings"
        tabIndex={-1}
      >
        <h2 className="settings-heading">Settings</h2>
        <div className="settings-row">
          <span className="settings-label">Show and hide spektrum</span>
          <kbd className="chord" data-recording={recording || undefined}>
            {recording ? "Press the new shortcut" : summon ? showChord(summon.chord, MAC) : "…"}
          </kbd>
          <button
            type="button"
            tabIndex={-1}
            className="text-button"
            onMouseDown={(event) => event.preventDefault()}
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
      </div>
    </div>
  );
}
