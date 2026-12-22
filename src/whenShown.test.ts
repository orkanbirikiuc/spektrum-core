import { afterEach, expect, test, vi } from "vitest";
import { whenShown } from "./whenShown";

afterEach(() => vi.restoreAllMocks());

test("a change is taken at once in sight, and once on showing when it came while hidden", () => {
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const refresh = vi.fn();
  const { changed, stop } = whenShown(refresh);
  changed();
  expect(refresh).toHaveBeenCalledTimes(1);

  hidden.mockReturnValue(true);
  changed();
  changed();
  expect(refresh).toHaveBeenCalledTimes(1);
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("focus"));
  expect(refresh).toHaveBeenCalledTimes(2);

  stop();
  changed();
  hidden.mockReturnValue(true);
  window.dispatchEvent(new Event("focus"));
  expect(refresh).toHaveBeenCalledTimes(3);
});
