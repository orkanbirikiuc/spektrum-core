import { useEffect, useRef } from "react";
import type { Workspace } from "./workspace";

export function EditorHost({ workspace }: { workspace: Workspace }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (host.current) return workspace.mount(host.current);
  }, [workspace]);

  return <div ref={host} className="editor" />;
}
