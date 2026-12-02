import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useEffect, useRef } from "react";
import { type Buffer, saveBuffer } from "../core";
import { createAutosave } from "./autosave";
import { editorExtensions } from "./extensions";

type Props = {
  buffer: Buffer;
  onDismiss: () => void;
  onSaveResult: (error: unknown) => void;
};

export function Editor({ buffer, onDismiss, onSaveResult }: Props) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!host.current) return;
    const autosave = createAutosave({
      read: () => view.state.doc.toString(),
      write: (content) => saveBuffer(buffer.id, content),
      onResult: onSaveResult,
    });
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: buffer.content,
        extensions: [
          editorExtensions({ onDismiss }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) autosave.markDirty();
          }),
        ],
      }),
    });
    const focus = () => view.focus();
    focus();
    window.addEventListener("focus", focus);
    window.addEventListener("blur", autosave.flush);
    return () => {
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", autosave.flush);
      autosave.flush();
      view.destroy();
    };
  }, [buffer, onDismiss, onSaveResult]);

  return <div ref={host} className="editor" />;
}
