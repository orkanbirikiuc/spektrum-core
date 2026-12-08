import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  replaceAll,
  replaceNext,
  SearchQuery,
  setSearchQuery,
} from "@codemirror/search";
import { type EditorView, type Panel, runScopeHandlers, type ViewUpdate } from "@codemirror/view";

// Counting stops here, so a common letter in a long text costs nothing.
const MOST = 999;

const ICONS = {
  previous: "M3 7.5l3-3 3 3",
  next: "M3 4.5l3 3 3-3",
  close: "M3 3l6 6M9 3l-6 6",
};

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string>,
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) made.setAttribute(name, value);
  made.append(...children);
  return made;
}

function button(className: string, label: string, content: Node | string, run: () => void) {
  const made = element("button", { type: "button", class: className, tabindex: "-1" }, [content]);
  if (content !== label) made.setAttribute("aria-label", label);
  made.title = label;
  // The keyboard stays in the field that has it.
  made.addEventListener("mousedown", (event) => event.preventDefault());
  made.addEventListener("click", run);
  return made;
}

function icon(path: string): SVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("aria-hidden", "true");
  svg.append(document.createElementNS("http://www.w3.org/2000/svg", "path"));
  svg.firstElementChild?.setAttribute("d", path);
  return svg;
}

// How many places the query matches, and which of them is selected.
function count(view: EditorView, query: SearchQuery): string {
  if (!query.search || !query.valid) return query.search ? "Not a pattern" : "";
  const { from, to } = view.state.selection.main;
  const cursor = query.getCursor(view.state);
  let total = 0;
  let at = 0;
  for (let match = cursor.next(); !match.done; match = cursor.next()) {
    total++;
    if (match.value.from === from && match.value.to === to) at = total;
    if (total > MOST) return `${MOST}+`;
  }
  if (total === 0) return "No results";
  return at ? `${at} of ${total}` : `${total}`;
}

// Find and replace as a bar above the text, in place of CodeMirror's own
// panel: a field, three ways to match, steps to the next and previous match,
// and under it what to put in their place.
export function findPanel(view: EditorView): Panel {
  let query = getSearchQuery(view.state);

  const commit = () => {
    const next = new SearchQuery({
      search: search.value,
      replace: replace.value,
      caseSensitive: toggles.matchCase.getAttribute("aria-pressed") === "true",
      wholeWord: toggles.wholeWord.getAttribute("aria-pressed") === "true",
      regexp: toggles.regexp.getAttribute("aria-pressed") === "true",
    });
    if (next.eq(query)) return;
    query = next;
    view.dispatch({ effects: setSearchQuery.of(next) });
  };

  const field = (name: string, label: string, main: boolean) => {
    const made = element("input", {
      class: "find-field",
      name,
      placeholder: label,
      "aria-label": label,
      spellcheck: "false",
      autocomplete: "off",
      ...(main ? { "main-field": "true" } : {}),
    });
    made.addEventListener("input", commit);
    return made;
  };
  const toggle = (label: string, text: string) => {
    const made = button("find-toggle", label, text, () => {
      made.setAttribute("aria-pressed", String(made.getAttribute("aria-pressed") !== "true"));
      commit();
    });
    return made;
  };

  const search = field("search", "Find", true);
  const replace = field("replace", "Replace", false);
  const toggles = {
    matchCase: toggle("Match case", "Aa"),
    wholeWord: toggle("Whole word", "W"),
    regexp: toggle("Regular expression", ".*"),
  };
  const found = element("span", { class: "find-count", "aria-live": "polite" });

  const show = () => {
    search.value = query.search;
    replace.value = query.replace;
    toggles.matchCase.setAttribute("aria-pressed", String(query.caseSensitive));
    toggles.wholeWord.setAttribute("aria-pressed", String(query.wholeWord));
    toggles.regexp.setAttribute("aria-pressed", String(query.regexp));
    found.textContent = count(view, query);
  };

  const dom = element("div", { class: "find" }, [
    element("div", { class: "find-row" }, [
      search,
      toggles.matchCase,
      toggles.wholeWord,
      toggles.regexp,
      found,
      button("icon-button find-step", "Previous match", icon(ICONS.previous), () =>
        findPrevious(view),
      ),
      button("icon-button find-step", "Next match", icon(ICONS.next), () => findNext(view)),
      button("icon-button find-step", "Close", icon(ICONS.close), () => closeSearchPanel(view)),
    ]),
    element("div", { class: "find-row" }, [
      replace,
      button("find-action", "Replace", "Replace", () => replaceNext(view)),
      button("find-action", "Replace all", "All", () => replaceAll(view)),
    ]),
  ]);
  dom.addEventListener("keydown", (event) => {
    if (runScopeHandlers(view, event, "search-panel")) {
      event.preventDefault();
    } else if (event.key === "Enter" && event.target === search) {
      event.preventDefault();
      (event.shiftKey ? findPrevious : findNext)(view);
    } else if (event.key === "Enter" && event.target === replace) {
      event.preventDefault();
      replaceNext(view);
    }
  });
  show();

  return {
    dom,
    top: true,
    mount: () => search.select(),
    update: (update: ViewUpdate) => {
      const stated = getSearchQuery(update.state);
      const asked = update.transactions.some((transaction) =>
        transaction.effects.some((effect) => effect.is(setSearchQuery)),
      );
      if (!stated.eq(query)) {
        query = stated;
        show();
      } else if (asked || update.docChanged || update.selectionSet) {
        found.textContent = count(view, query);
      }
    },
  };
}
