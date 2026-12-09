import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { Keep } from "./Keep";
import type { KeepAsk } from "./workspace";

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

async function open(ask: KeepAsk) {
  const actions = { onNew: vi.fn(), onReplace: vi.fn(), onClose: vi.fn() };
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => {
    root?.render(<Keep ask={ask} groups={async () => ["Blocks", "Templates"]} {...actions} />);
  });

  const fields = () => [...host.querySelectorAll("input")] as HTMLInputElement[];
  const button = (label: string) =>
    [...host.querySelectorAll("button")].find((each) => each.textContent === label) as
      | HTMLButtonElement
      | undefined;
  const type = (field: HTMLInputElement | undefined, text: string) =>
    act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setValue?.call(field, text);
      field?.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const submit = () =>
    act(async () => {
      host.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true }));
    });
  const click = (label: string) => act(async () => button(label)?.click());
  return { ...actions, host, fields, button, type, submit, click };
}

const TAB: KeepAsk = {
  kind: "name",
  text: "# Draft\nbody",
  suggested: "Draft",
  group: null,
  tab: "b0",
};

test("it asks for a name with the suggested one selected, and offers the groups in use", async () => {
  const { host, fields } = await open(TAB);
  const [name, group] = fields();

  expect(host.querySelector("h2")?.textContent).toBe("Keep this tab");
  expect(document.activeElement).toBe(name);
  expect([name?.value, name?.selectionStart, name?.selectionEnd]).toEqual(["Draft", 0, 5]);
  expect(group?.value).toBe("");
  expect([...host.querySelectorAll("option")].map((each) => each.value)).toEqual([
    "Blocks",
    "Templates",
  ]);
});

test("Enter keeps under the name and group typed, and closes", async () => {
  const { onNew, onClose, fields, type, submit } = await open(TAB);
  const [name, group] = fields();
  await type(name, "Review request");
  await type(group, " Templates ");

  await submit();

  expect(onNew).toHaveBeenCalledWith("Review request", "Templates", "# Draft\nbody", "b0");
  expect(onClose).toHaveBeenCalledOnce();
});

test("a selection is kept without a tab, and with no group", async () => {
  const { onNew, host, submit } = await open({ ...TAB, text: "the part", tab: null });

  expect(host.querySelector("h2")?.textContent).toBe("Keep the selection");
  await submit();

  expect(onNew).toHaveBeenCalledWith("Draft", null, "the part", null);
});

test("nothing is kept without a name", async () => {
  const { onNew, onClose, fields, button, type, submit } = await open(TAB);
  await type(fields()[0], "  ");

  await submit();

  expect(button("Keep")?.disabled).toBe(true);
  expect(onNew).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

test("Escape and Cancel close without keeping", async () => {
  const { onNew, onClose, fields, click } = await open(TAB);

  await act(async () => {
    fields()[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  await click("Cancel");

  expect(onClose).toHaveBeenCalledTimes(2);
  expect(onNew).not.toHaveBeenCalled();
});

const MOVED: KeepAsk = {
  kind: "moved",
  text: "my edit",
  tab: "b0",
  item: {
    id: "i1",
    name: "Review request",
    content: "later",
    group: "Templates",
    color: null,
    revision: 2,
  },
};

test("when the library moved on, the safe choice has the keyboard", async () => {
  const { host, button } = await open(MOVED);

  expect(host.querySelector("h2")?.textContent).toBe(
    "“Review request” has a later text in the library",
  );
  expect(document.activeElement).toBe(button("Keep as a new text"));
});

test("replacing puts this tab's text over the later one", async () => {
  const { onReplace, onNew, onClose, click } = await open(MOVED);

  await click("Replace it");

  expect(onReplace).toHaveBeenCalledWith("b0");
  expect(onNew).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledOnce();
});

test("keeping it as a new text asks for a name, starting from the item's", async () => {
  const { onNew, onReplace, fields, click, type, submit } = await open(MOVED);

  await click("Keep as a new text");
  const [name, group] = fields();
  expect([name?.value, group?.value]).toEqual(["Review request", "Templates"]);
  await type(name, "Review request, mine");
  await submit();

  expect(onNew).toHaveBeenCalledWith("Review request, mine", "Templates", "my edit", "b0");
  expect(onReplace).not.toHaveBeenCalled();
});
