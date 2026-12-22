// Runs `refresh` now if the window is in sight, or once as it comes up. A page
// that is drawn again while its window is hidden keeps WebKit's display timer
// running until the window is next shown, which costs power all that time.
// Returns the handler to call on each change, and the way to stop.
export function whenShown(refresh: () => void): { changed: () => void; stop: () => void } {
  let waiting = false;
  const shown = () => {
    if (!waiting || document.hidden) return;
    waiting = false;
    refresh();
  };
  document.addEventListener("visibilitychange", shown);
  window.addEventListener("focus", shown);
  return {
    changed: () => {
      waiting = true;
      shown();
    },
    stop: () => {
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener("focus", shown);
    },
  };
}
