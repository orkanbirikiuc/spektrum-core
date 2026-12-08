import { type RefObject, useEffect } from "react";

// Closes a floating panel on a press anywhere outside it, and when the window
// loses the focus.
export function useDismiss(panel: RefObject<HTMLElement | null>, onClose: () => void): void {
  useEffect(() => {
    const away = (event: MouseEvent) => {
      if (!panel.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("mousedown", away);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("mousedown", away);
      window.removeEventListener("blur", onClose);
    };
  }, [panel, onClose]);
}
