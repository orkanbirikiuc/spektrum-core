import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createAutosave } from "./autosave";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function setup(write = vi.fn(async (_content: string) => {})) {
  const state = { text: "" };
  const onResult = vi.fn();
  const autosave = createAutosave({ read: () => state.text, write, onResult, delay: 250 });
  const type = (text: string) => {
    state.text = text;
    autosave.markDirty();
  };
  return { autosave, type, write, onResult };
}

test("a burst of changes is written once, with the latest text", async () => {
  const { type, write } = setup();

  type("a");
  type("ab");
  type("abc");
  await vi.advanceTimersByTimeAsync(250);

  expect(write.mock.calls).toEqual([["abc"]]);
});

test("steady typing still reaches the disk every interval", async () => {
  const { type, write } = setup();

  type("a");
  await vi.advanceTimersByTimeAsync(200);
  type("ab");
  await vi.advanceTimersByTimeAsync(200);
  type("abc");
  await vi.advanceTimersByTimeAsync(250);

  expect(write.mock.calls).toEqual([["ab"], ["abc"]]);
});

test("flush writes at once and nothing is written twice", async () => {
  const { autosave, type, write } = setup();

  type("now");
  autosave.flush();
  await vi.advanceTimersByTimeAsync(1000);

  expect(write.mock.calls).toEqual([["now"]]);
});

test("flush with nothing changed writes nothing", async () => {
  const { autosave, write } = setup();

  autosave.flush();
  await vi.advanceTimersByTimeAsync(1000);

  expect(write).not.toHaveBeenCalled();
});

test("a failed write is reported and a later success clears it", async () => {
  const write = vi
    .fn<(content: string) => Promise<void>>()
    .mockRejectedValueOnce(new Error("disk full"))
    .mockResolvedValue(undefined);
  const { type, onResult } = setup(write);

  type("a");
  await vi.advanceTimersByTimeAsync(250);
  type("ab");
  await vi.advanceTimersByTimeAsync(250);

  expect(onResult.mock.calls).toEqual([[new Error("disk full")], [undefined]]);
});
