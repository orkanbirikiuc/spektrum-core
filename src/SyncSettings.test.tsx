import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import type { Connected, SyncStatus } from "./core";
import { type SyncApi, SyncSettings } from "./SyncSettings";

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

const APART: SyncStatus = {
  url: null,
  device: null,
  last: null,
  error: null,
  stopped: null,
  held: 0,
  refused: 0,
};
const TIED: SyncStatus = { ...APART, url: "https://sync.example.net/", device: "Mac" };

async function open(status: SyncStatus, connect?: SyncApi["connect"]) {
  let changed = () => {};
  const sync = {
    status: vi.fn(async () => status),
    connect: vi.fn(
      connect ?? (async (): Promise<Connected> => ({ result: "connected", status: TIED })),
    ),
    disconnect: vi.fn(async () => APART),
    now: vi.fn(async () => {}),
    goOn: vi.fn(async () => TIED),
    onChanged: (handler: () => void) => {
      changed = handler;
      return () => {};
    },
  };
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => {
    root?.render(<SyncSettings sync={sync} />);
  });
  const fields = () => [...host.querySelectorAll("input")] as HTMLInputElement[];
  const type = (field: HTMLInputElement | undefined, text: string) =>
    act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setValue?.call(field, text);
      field?.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const button = (label: string) =>
    [...host.querySelectorAll("button")].find((each) => each.textContent === label);
  const click = (label: string) => act(async () => button(label)?.click());
  const submit = () =>
    act(async () => {
      host.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true }));
    });
  const notes = () =>
    [...host.querySelectorAll(".settings-note, .settings-problem")].map((each) => each.textContent);
  return {
    sync,
    host,
    fields,
    type,
    button,
    click,
    submit,
    notes,
    changed: () => act(async () => changed()),
  };
}

test("apart from a server, it asks for the address and the token and connects with them", async () => {
  const { sync, host, fields, type, button, submit } = await open(APART);
  const [url, token] = fields();

  expect(token?.type).toBe("password");
  expect(button("Connect")?.disabled).toBe(true);
  await type(url, "https://sync.example.net");
  await type(token, "spk_secret");
  await submit();

  expect(sync.connect).toHaveBeenCalledWith("https://sync.example.net", "spk_secret", false);
  expect(host.querySelector("form")).toBeNull();
  expect([...host.querySelectorAll(".sync-value")].map((each) => each.textContent)).toEqual([
    "https://sync.example.net/",
    "Mac",
  ]);
});

test("a server that cannot be reached or refuses the token is said, and the fields stay", async () => {
  const { fields, type, submit, notes } = await open(APART, async () => {
    throw "the server does not know this device's token";
  });
  await type(fields()[0], "https://sync.example.net");
  await type(fields()[1], "spk_wrong");

  await submit();

  expect(notes()).toContain("the server does not know this device's token");
  expect(fields()[1]?.value).toBe("spk_wrong");
});

test("another server than before is connected to only when the owner says to merge", async () => {
  const answers: Connected[] = [{ result: "different" }, { result: "connected", status: TIED }];
  const { sync, fields, type, submit, click, notes, host } = await open(
    APART,
    async () => answers.shift() as Connected,
  );
  await type(fields()[0], "https://other.example.net");
  await type(fields()[1], "spk_secret");

  await submit();
  expect(notes()[0]).toMatch(/^This is another server than the library last synced with\./);
  expect(host.querySelector("form")).not.toBeNull();

  await click("Connect and Merge");
  expect(sync.connect).toHaveBeenLastCalledWith("https://other.example.net", "spk_secret", true);
  expect(host.querySelector("form")).toBeNull();
});

test("tied to a server, it says how the last round went and reads again when one ends", async () => {
  const status = { ...TIED, last: Date.now() - 5 * 60_000 };
  const { sync, notes, click, changed } = await open(status);

  expect(notes()).toEqual(["Synced 5 min ago"]);
  await click("Sync Now");
  expect(sync.now).toHaveBeenCalledOnce();

  status.last = Date.now();
  sync.status.mockResolvedValueOnce({ ...status, error: "the server could not be reached" });
  await changed();
  expect(notes()).toEqual(["Not synced: the server could not be reached. It will be tried again."]);
});

test("texts that wait are counted", async () => {
  const { notes } = await open({ ...TIED, last: Date.now(), held: 1, refused: 2 });

  expect(notes()).toEqual([
    "Synced just now",
    "1 entry was changed by a newer spektrum and waits for this copy to be updated.",
    "2 entries are too large for the server and stay on this device.",
  ]);
});

test("a restored server waits for the owner to go on", async () => {
  const { sync, notes, button, click } = await open({
    ...TIED,
    stopped: { why: "restored", epoch: 2 },
  });

  expect(notes()[0]).toMatch(/^The server was restored from a backup/);
  expect(button("Sync Now")).toBeUndefined();
  await click("Go On");

  expect(sync.goOn).toHaveBeenCalledOnce();
  expect(notes()).toEqual(["Not synced yet"]);
});

test("a refused token can only be disconnected from", async () => {
  const { sync, notes, button, click, host } = await open({
    ...TIED,
    stopped: { why: "unauthorized" },
  });

  expect(notes()[0]).toMatch(/^The server does not know this device's token\./);
  expect(button("Sync Now")).toBeUndefined();
  expect(button("Go On")).toBeUndefined();
  await click("Disconnect");

  expect(sync.disconnect).toHaveBeenCalledOnce();
  expect(host.querySelector("form")).not.toBeNull();
});
