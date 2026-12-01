import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useEffect, useRef } from "react";
import { editorExtensions } from "./extensions";

export function Editor({ onDismiss }: { onDismiss: () => void }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!host.current) return;
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({ extensions: editorExtensions({ onDismiss }) }),
    });
    const focus = () => view.focus();
    focus();
    window.addEventListener("focus", focus);
    return () => {
      window.removeEventListener("focus", focus);
      view.destroy();
    };
  }, [onDismiss]);

  return <div ref={host} className="editor" />;
}
