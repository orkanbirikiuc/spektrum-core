import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createAutosave } from "./autosave";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function setup(write = vi.fn(async (_id: string, _content: string) => {})) {
  const texts = new Map<string, string>();
  const onResult = vi.fn();
  const autosave = createAutosave({ read: (id) => texts.get(id), write, onResult, delay: 250 });
  const type = (id: string, text: string) => {
    texts.set(id, text);
    autosave.markDirty(id);
  };
  return { autosave, type, texts, write, onResult };
}

test("a burst of changes is written once, with the latest text", async () => {
  const { type, write } = setup();

  type("a", "h");
  type("a", "he");
  type("a", "hey");
  await vi.advanceTimersByTimeAsync(250);

  expect(write.mock.calls).toEqual([["a", "hey"]]);
});

test("steady typing still reaches the disk every interval", async () => {
  const { type, write } = setup();

  type("a", "h");
  await vi.advanceTimersByTimeAsync(200);
  type("a", "he");
  await vi.advanceTimersByTimeAsync(200);
  type("a", "hey");
  await vi.advanceTimersByTimeAsync(250);

  expect(write.mock.calls).toEqual([
    ["a", "he"],
    ["a", "hey"],
  ]);
});

test("each changed buffer is written under its own id", async () => {
  const { type, write } = setup();

  type("a", "one");
  type("b", "two");
  await vi.advanceTimersByTimeAsync(250);

  expect(write.mock.calls).toEqual([
    ["a", "one"],
    ["b", "two"],
  ]);
});

test("flush writes at once, resolves when written, and nothing is written twice", async () => {
  const { autosave, type, write } = setup();

  type("a", "now");
  await autosave.flush();
  expect(write.mock.calls).toEqual([["a", "now"]]);

  await vi.advanceTimersByTimeAsync(1000);
  expect(write).toHaveBeenCalledOnce();
});

test("flush with nothing changed writes nothing", async () => {
  const { autosave, write } = setup();

  await autosave.flush();
  await vi.advanceTimersByTimeAsync(1000);

  expect(write).not.toHaveBeenCalled();
});

test("a buffer that is gone by the time of the write is skipped", async () => {
  const { autosave, type, texts, write } = setup();

  type("a", "text");
  texts.delete("a");
  await autosave.flush();

  expect(write).not.toHaveBeenCalled();
});

test("a failed write is reported and a later success clears it", async () => {
  const write = vi
    .fn<(id: string, content: string) => Promise<void>>()
    .mockRejectedValueOnce(new Error("disk full"))
    .mockResolvedValue(undefined);
  const { type, onResult } = setup(write);

  type("a", "h");
  await vi.advanceTimersByTimeAsync(250);
  type("a", "he");
  await vi.advanceTimersByTimeAsync(250);

  expect(onResult.mock.calls).toEqual([[new Error("disk full")], [undefined]]);
});
